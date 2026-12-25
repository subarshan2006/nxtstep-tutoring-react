import {createServer} from "node:http";
import {createReadStream,existsSync,statSync} from "node:fs";
import {resolve,extname,sep} from "node:path";
import {createApi} from "./api.mjs";
const root=resolve("dist"),api=createApi(process.env);
if(!existsSync(resolve(root,"index.html"))){console.error("Run npm run build first.");process.exit(1)}
const mime={".html":"text/html; charset=utf-8",".js":"application/javascript",".css":"text/css",".png":"image/png",".webp":"image/webp",".svg":"image/svg+xml",".ico":"image/x-icon",".txt":"text/plain"};
createServer((req,res)=>{
 const next=()=>{try{const url=new URL(req.url,"http://localhost"),name=resolve(root,"."+decodeURIComponent(url.pathname));
 if(name!==root&&!name.startsWith(root+sep)){res.writeHead(403);return res.end("Forbidden")}
 let file=existsSync(name)&&statSync(name).isFile()?name:resolve(root,"index.html");
 if(req.method!=="GET"&&req.method!=="HEAD"){res.writeHead(405);return res.end()}
 res.setHeader("Content-Type",mime[extname(file)]||"application/octet-stream");res.setHeader("X-Content-Type-Options","nosniff");if(req.method==="HEAD")return res.end();createReadStream(file).pipe(res);
 }catch{res.writeHead(400);res.end("Invalid request")}};
 api(req,res,next).catch(()=>{if(!res.headersSent)res.writeHead(500);res.end("Request failed")});
}).listen(Number(process.env.PORT)||3000,"0.0.0.0",()=>console.log("NxtStep Tutoring is running"));
