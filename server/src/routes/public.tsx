// Public pages linked from the Google sign-in screen: home, privacy policy, terms.
// The privacy text must match what the code actually stores (ADR 0004).
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import type { Child, FC } from 'hono/jsx';
import type { Env } from '../context.js';

const css = `
body{margin:0;font:16px/1.65 "Segoe UI",system-ui,sans-serif;background:#0f1715;color:#e6efe9}
main{max-width:760px;margin:0 auto;padding:40px 24px 64px}a{color:#7fd3b0}h1{font-size:28px;margin:0 0 8px}
h2{font-size:19px;margin:32px 0 8px}nav{display:flex;gap:18px;margin-bottom:32px;font-size:14px}
.muted{color:#9fb5ab;font-size:14px}ul{padding-left:22px}li{margin:4px 0}
`;

const Page: FC<{ title: string; children?: Child }> = ({ title, children }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{`${title} · Noor`}</title>
      <style dangerouslySetInnerHTML={{ __html: css }} />
    </head>
    <body>
      <main>
        <nav><a href="/">Noor</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav>
        {children}
      </main>
    </body>
  </html>
);

const UPDATED = '29 November 2026';

export const publicRoutes = new Hono<Env>()
  .use(secureHeaders({ contentSecurityPolicy: { defaultSrc: ["'none'"], styleSrc: ["'unsafe-inline'"], frameAncestors: ["'none'"] } }))
  .get('/', (c) => c.html(
    <Page title="Prayer companion for Windows">
      <h1>Noor — Prayer Companion</h1>
      <p>Noor is a Windows app that calculates prayer times on your PC, plays the adhan, and shows short reminders on the taskbar: verified Quran verses, hadith, duas and your own messages.</p>
      <p>This address is Noor's server. It keeps your account, your reminder messages and your list in step across your devices. Prayer times are always calculated on your own PC.</p>
      <p class="muted"><a href="/privacy">Privacy policy</a> · <a href="/terms">Terms of service</a></p>
    </Page>,
  ))
  .get('/privacy', (c) => {
    const contact = c.var.deps.config.CONTACT_EMAIL;
    return c.html(
      <Page title="Privacy policy">
        <h1>Privacy policy</h1>
        <p class="muted">Last updated {UPDATED}</p>
        <h2>What Noor stores on its server</h2>
        <ul>
          <li>Your account: email address, display name, and for Google sign-in your Google account id, name and profile picture address. Passwords are stored only as an argon2id hash.</li>
          <li>Your reminder content: messages you write yourself, which library items are in your taskbar list, their order, favourites and whether they are switched on, and your rotation settings (interval, shuffle, schedule, interface language).</li>
          <li>Sign-in sessions and devices: a device name, platform and app version, and when each session was last used, so you can see and sign out your devices. Refresh tokens are stored only as a hash.</li>
          <li>Only if you turn on "Learn from how I use reminders": which messages were shown, opened, starred, hidden or skipped, with the hour of day. Turning it off deletes this record.</li>
        </ul>
        <h2>What stays on your PC</h2>
        <p>Your location, calculated prayer times, adhan history, which screen a message appears on, and window positions never leave your PC.</p>
        <h2>How it is used</h2>
        <p>Only to run Noor for you: to sign you in, sync your reminders between your devices and, if you opted in, to choose better reminders for you. Noor does not sell data, show ads or share your data with third parties. There is no analytics or tracking.</p>
        <h2>Google sign-in</h2>
        <p>With Google sign-in Noor asks Google only for your basic profile (name, email address, picture) to create or find your Noor account. Noor does not access any other Google data. Noor's use of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.</p>
        <h2>Where it is kept</h2>
        <p>On Noor's own server (a virtual private server), in a database that is not reachable from the internet. Connections use HTTPS.</p>
        <h2>Your choices</h2>
        <ul>
          <li>Delete your account at any time in the app (Account → Delete account). This deletes everything stored for it.</li>
          <li>Sign out any device in the app (Account → Signed-in devices).</li>
          <li>Turn personalisation on or off in the app (Account).</li>
        </ul>
        <h2>Contact</h2>
        <p>{contact ? <>Questions: <a href={`mailto:${contact}`}>{contact}</a>.</> : 'Use the support email shown on the Google sign-in screen.'}</p>
      </Page>,
    );
  })
  .get('/terms', (c) => c.html(
    <Page title="Terms of service">
      <h1>Terms of service</h1>
      <p class="muted">Last updated {UPDATED}</p>
      <ul>
        <li>Noor is provided free of charge and as is, without warranty. Prayer times are astronomical calculations; check them against your local mosque, especially for fasting.</li>
        <li>Ayat and hadith in the Noor library are published only after review, with their source. Your own messages are yours; you are responsible for what you write.</li>
        <li>Do not misuse the service: no attempts to access other people's accounts, overload the server or break its security.</li>
        <li>You can stop using Noor and delete your account at any time. Accounts that misuse the service may be disabled.</li>
        <li>These terms may change; the date above shows the latest version.</li>
      </ul>
      <p>See also the <a href="/privacy">privacy policy</a>.</p>
    </Page>,
  ));
