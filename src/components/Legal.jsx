import { useEffect, useState } from "react";
import { LEGAL_DOCS } from "../legalContent";

const BASE = import.meta.env.BASE_URL;

export default function Legal({ page }) {
  const [open, setOpen] = useState(false);
  const doc = LEGAL_DOCS[page] || LEGAL_DOCS.privacy;

  useEffect(() => {
    document.title = doc.title;
    window.scrollTo(0, 0);
  }, [doc.title]);

  return (
    <div className="legal-page">
      <header className="header">
        <div className="nav wrap">
          <a className="brand" href={BASE} aria-label="NxtStep Tutoring home">
            <img
              className="brand-logo"
              src={`${BASE}assets/nxtstep-logo.webp`}
              alt="NxtStep Tutoring — Understand, Think, Apply"
              width="600"
              height="400"
            />
          </a>
          <button
            className="menu"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <span></span>
            <span></span>
            <span></span>
          </button>
          <nav
            aria-label="Legal navigation"
            className={open ? "open" : ""}
            onClick={() => setOpen(false)}
          >
            <a href={BASE}>Home</a>
            <a href={`${BASE}privacy-policy`}>Privacy Policy</a>
            <a href={`${BASE}terms-and-conditions`}>Terms &amp; Conditions</a>
            <a href={`${BASE}#contact`}>Contact</a>
          </nav>
          <a className="btn nav-cta" href={`${BASE}#contact`}>
            Enquire now
          </a>
        </div>
      </header>

      <main className="wrap legal-main">
        <article className="legal-card">
          <span className="eyebrow">
            <span className="dot"></span> {doc.eyebrow}
          </span>
          <h1>{doc.heading}</h1>
          <p className="legal-meta">{doc.updated}</p>
          <p className="legal-intro">{doc.intro}</p>

          {doc.sections.map((section) => (
            <section className="legal-section" key={section.heading}>
              <h2>{section.heading}</h2>
              {section.paragraphs?.map((text, idx) => (
                <p key={idx}>{text}</p>
              ))}
              {section.list?.length ? (
                <ul>
                  {section.list.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}
        </article>
      </main>

      <footer className="wrap footer">
        <a className="brand" href={BASE}>
          <img
            className="brand-logo"
            src={`${BASE}assets/nxtstep-logo.webp`}
            alt="NxtStep Tutoring — Understand, Think, Apply"
            width="600"
            height="400"
          />
        </a>
        <p>Helping students take their next step in mathematics.</p>
        <div>
          <a href={BASE}>Home</a>
          <a href={`${BASE}privacy-policy`}>Privacy Policy</a>
          <a href={`${BASE}terms-and-conditions`}>Terms &amp; Conditions</a>
          <a href={`${BASE}session-report`}>Tutor portal</a>
        </div>
        <small>© 2026 NxtStep Tutoring</small>
      </footer>
    </div>
  );
}
