import { createContext, useContext, type Child, type FC } from 'hono/jsx';

const css = `
*{box-sizing:border-box}body{margin:0;font:14px/1.5 "Segoe UI",system-ui,sans-serif;background:#0f1715;color:#e6efe9}
a{color:#7fd3b0}header{display:flex;gap:18px;align-items:center;padding:12px 24px;background:#14201c;border-bottom:1px solid #22332d}
header strong{font-size:16px;margin-right:12px}header nav a{text-decoration:none;color:#b9cdc4}header nav a:hover{color:#fff}
header .who{margin-left:auto;color:#8aa197;font-size:13px}main{max-width:1100px;margin:0 auto;padding:24px}
h1{font-size:20px;margin:0 0 16px}table{width:100%;border-collapse:collapse;background:#14201c;border-radius:8px;overflow:hidden}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #22332d;vertical-align:top}th{color:#8aa197;font-weight:600;font-size:12px;text-transform:uppercase}
input,select,textarea{width:100%;padding:8px;border-radius:6px;border:1px solid #2d443b;background:#0f1715;color:#e6efe9;font:inherit}
textarea{min-height:80px}label{display:block;font-size:12px;color:#8aa197;margin:12px 0 4px}
button,.btn{display:inline-block;padding:8px 14px;border-radius:6px;border:0;background:#2f9e74;color:#fff;font:inherit;cursor:pointer;text-decoration:none}
button.secondary,.btn.secondary{background:#2d443b}button.danger{background:#a33c3c}
.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}.card{background:#14201c;border:1px solid #22332d;border-radius:8px;padding:16px}
.flash{padding:10px 14px;border-radius:6px;margin-bottom:16px}.flash.error{background:#4a1f1f;color:#ffd6d6}.flash.ok{background:#1d3b2e;color:#c9f2de}
.muted{color:#8aa197}.pill{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;background:#22332d}
.pill.published{background:#1d4d38}.pill.draft{background:#4d4120}.pill.archived{background:#3a3a3a}.pill.verified{background:#1d3f4d}
.filters{display:flex;gap:8px;margin-bottom:12px}.filters>*{width:auto}.actions{display:flex;gap:8px;margin-top:16px}
.ar{font-family:"Amiri","Traditional Arabic",serif;font-size:18px;direction:rtl}.tags{display:flex;flex-wrap:wrap;gap:6px 16px}
.tags label{display:flex;gap:6px;align-items:center;margin:0;color:#e6efe9;font-size:13px}.tags input{width:auto}
`;

export const Layout: FC<{ title: string; user?: { email: string; role: string } | undefined; flash?: { kind: 'ok' | 'error'; text: string } | undefined; children?: Child }> = ({ title, user, flash, children }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{`${title} · Noor admin`}</title>
      <style dangerouslySetInnerHTML={{ __html: css }} />
    </head>
    <body>
      {user && (
        <header>
          <strong>Noor admin</strong>
          <nav style="display:flex;gap:16px">
            <a href="/admin">Overview</a>
            <a href="/admin/items">Content</a>
            <a href="/admin/sources">Sources</a>
            <a href="/admin/tags">Tags</a>
            {user.role === 'admin' && <a href="/admin/users">Users</a>}
          </nav>
          <span class="who">{user.email} · {user.role}</span>
          <form method="post" action="/admin/logout" style="margin:0"><CsrfField /><button class="secondary" type="submit">Sign out</button></form>
        </header>
      )}
      <main>
        {flash && <div class={`flash ${flash.kind}`}>{flash.text}</div>}
        {children}
      </main>
    </body>
  </html>
);

/** The request's CSRF token, provided around every page by the admin router. */
export const CsrfContext = createContext('');
export const CsrfField: FC = () => <input type="hidden" name="_csrf" value={useContext(CsrfContext)} />;
