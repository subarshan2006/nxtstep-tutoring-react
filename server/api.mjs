import {DatabaseSync} from "node:sqlite";
import {mkdirSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {randomUUID, timingSafeEqual, createHash} from "node:crypto";
const digest=s=>createHash("sha256").update(s).digest();
function equal(a,b){return timingSafeEqual(digest(String(a)),digest(String(b)))}
function send(res,status,data){res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});res.end(JSON.stringify(data))}
async function body(req){if(!req.headers["content-type"]?.startsWith("application/json"))throw Object.assign(new Error("JSON required"),{status:415});let raw="";for await(const c of req){raw+=c;if(Buffer.byteLength(raw)>16000)throw Object.assign(new Error("Request too large"),{status:413})}try{return JSON.parse(raw)}catch{throw Object.assign(new Error("Invalid JSON"),{status:400})}}
function clean(v,max){return typeof v==="string"?v.trim().slice(0,max):""}
function validDate(v){if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(v+"T00:00:00Z");return !isNaN(d.valueOf())&&d.toISOString().slice(0,10)===v}
async function notify(env,id,subject,fields,replyTo){if(!env.RESEND_API_KEY||!env.RESEND_FROM_EMAIL)return "not_configured";try{const r=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":id},body:JSON.stringify({from:env.RESEND_FROM_EMAIL,to:["kavitha.nextsteptutoring@gmail.com"],subject,text:Object.entries(fields).map(([k,v])=>k+": "+v).join("\n"),...(replyTo?{reply_to:replyTo}:{})}),signal:AbortSignal.timeout(10000)});return r.ok?"accepted":"failed"}catch{return "failed"}}
export function createApi(env=process.env){
 const path=resolve(env.DATA_PATH||"./data/nxtstep.sqlite");mkdirSync(dirname(path),{recursive:true});const db=new DatabaseSync(path);
 db.exec("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, kind TEXT NOT NULL, date TEXT NOT NULL, data TEXT NOT NULL); CREATE INDEX IF NOT EXISTS records_kind_date ON records(kind,date);");
 let tutors=[];try{const parsed=JSON.parse(env.TUTOR_ACCOUNTS_JSON||"[]");if(Array.isArray(parsed))tutors=parsed.filter(t=>typeof t.email==="string"&&typeof t.password==="string"&&t.password.length>=12)}catch{}
 const admin=env.ADMIN_PASSWORD?.length>=12&&env.ADMIN_EMAIL?{email:env.ADMIN_EMAIL,password:env.ADMIN_PASSWORD}:null;
 const users=[...(admin?[{...admin,admin:true}]:[]),...tutors.map(t=>({...t,admin:false}))];
 const attempts=new Map();
 function limited(req,kind,max){const key=kind+":"+req.socket.remoteAddress;const now=Date.now();if(attempts.size>10000)attempts.clear();let a=attempts.get(key);if(!a||a.until<now)a={count:0,until:now+60000};a.count++;attempts.set(key,a);return a.count>max}
 function identity(req){const h=req.headers.authorization;if(!h?.startsWith("Basic "))return null;let decoded;try{decoded=Buffer.from(h.slice(6),"base64").toString("utf8")}catch{return null}const i=decoded.indexOf(":");if(i<0)return null;const email=decoded.slice(0,i).toLowerCase(),password=decoded.slice(i+1);return users.find(u=>equal(u.email.toLowerCase(),email)&&equal(u.password,password))||null}
 function deny(req,res,role){if(!users.length){send(res,503,{error:"Staff access is not configured. Contact the administrator."});return}if(limited(req,"auth",20)){send(res,429,{error:"Too many attempts. Try again in a minute."});return}res.setHeader("WWW-Authenticate",'Basic realm="NxtStep staff", charset="UTF-8"');send(res,401,{error:role==="admin"?"Administrator access required.":"Authorized staff access required."});}
 function insert(kind,data){db.prepare("INSERT INTO records(id,kind,date,data) VALUES (?,?,?,?)").run(data.id,kind,data.date||data.submittedAt,JSON.stringify(data))}
 function update(data){db.prepare("UPDATE records SET data=? WHERE id=?").run(JSON.stringify(data),data.id)}
 return async function handle(req,res,next){
  const url=new URL(req.url,"http://localhost"),pathname=url.pathname.replace(/\/$/,"")||"/",isSession=pathname==="/api/sessions",isEnquiry=pathname==="/api/enquiries";
  const staffPage=["/session-report","/session-admin","/enquiry-admin"].includes(pathname);
  if(!isSession&&!isEnquiry&&!staffPage)return next();
  const user=identity(req),adminOnly=pathname==="/session-admin"||pathname==="/enquiry-admin"||(req.method==="GET"&&(isSession||isEnquiry));
  if((staffPage||isSession||adminOnly)&&(!user||adminOnly&&!user.admin)){if(user&&adminOnly)return send(res,403,{error:"Administrator access required."});return deny(req,res,adminOnly?"admin":"staff")}
  if(staffPage){res.setHeader("Cache-Control","no-store");return next()}
  try{
   if(req.method==="GET"){
    let data;if(isSession){const month=url.searchParams.get("month")||"";if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return send(res,400,{error:"Select a valid month."});data=db.prepare("SELECT data FROM records WHERE kind='session' AND date LIKE ? ORDER BY date DESC").all(month+"-%")}
    else data=db.prepare("SELECT data FROM records WHERE kind='enquiry' ORDER BY date DESC LIMIT 500").all();
    return send(res,200,{rows:data.map(r=>JSON.parse(r.data))})
   }
   if(req.method!=="POST")return send(res,405,{error:"Method not allowed"});
   if(req.headers.origin){let origin;try{origin=new URL(req.headers.origin)}catch{return send(res,403,{error:"Invalid origin"})}if(origin.host!==req.headers.host)return send(res,403,{error:"Invalid origin"})}
   if(limited(req,isSession?"session":"enquiry",isSession?30:10))return send(res,429,{error:"Too many submissions. Please try later."});
   const v=await body(req);if(!v||typeof v!=="object"||Array.isArray(v))return send(res,400,{error:"Invalid submission."});
   const id=randomUUID(),submittedAt=new Date().toISOString();
   if(isEnquiry){
    const name=clean(v.name,120),email=clean(v.email,254),level=clean(v.level,50),curriculum=clean(v.curriculum,50),message=clean(v.message,2000);
    if(v.website||!name||!/^\S+@\S+\.\S+$/.test(email)||!["Elementary math","Middle school math","High school math","Other"].includes(level)||!["US","Canadian","Other"].includes(curriculum))return send(res,400,{error:"Please enter valid enquiry details."});
    const data={id,name,email,level,curriculum,message,submittedAt,notificationStatus:"pending"};insert("enquiry",data);data.notificationStatus=await notify(env,id,"NxtStep Tutoring — New student enquiry",{name,email,level,curriculum,message},email);update(data);return send(res,201,{ok:true,notification:data.notificationStatus});
   }
   const date=clean(v.date,10),studentName=clean(v.studentName,120),subject=clean(v.subject,100),tutorName=clean(v.tutorName,120),sessionNo=Number(v.sessionNo),sessionType=clean(v.sessionType,20),studentUnderstanding=Number(v.studentUnderstanding),studentParticipation=Number(v.studentParticipation),previousHomeworkStatus=clean(v.previousHomeworkStatus,30),tutorRemarks=clean(v.tutorRemarks,2000);
   if(!validDate(date)||!studentName||!subject||!tutorName||!Number.isInteger(sessionNo)||sessionNo<1||sessionNo>100000||!["Regular","Demo"].includes(sessionType)||![1,2,3,4,5].includes(studentUnderstanding)||![1,2,3,4,5].includes(studentParticipation)||!["","Completed","Partial","Not completed"].includes(previousHomeworkStatus))return send(res,400,{error:"Please complete all required session details."});
   const data={id,date,studentName,subject,tutorName,sessionNo,sessionType,studentUnderstanding,studentParticipation,previousHomeworkStatus,tutorRemarks,submittedAt,submitterEmail:user.email,notificationStatus:"pending"};insert("session",data);data.notificationStatus=await notify(env,id,"NxtStep Tutoring — New tutor session report",data);update(data);return send(res,201,{ok:true,notification:data.notificationStatus});
  }catch(err){return send(res,err.status||500,{error:err.status?err.message:"Unable to complete request. Please try again."})}
 }
}
