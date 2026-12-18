// Direct human-controlled browser account management only. The consumer
// embeds remain responsible for chess and preferences; no bearer reaches HTML.
// Follows design/SKILL.md (approved pure-black system, knight, one scroll).
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon='<svg class="mark" viewBox="0 0 96 96" aria-hidden="true"><rect x="1" y="1" width="94" height="94" rx="23" fill="#f5f5f5"/><path fill="#0b0b0d" d="M29 75h38a3 3 0 0 1 0 6H29a3 3 0 0 1 0-6Zm3-5 2-9c2-9 9-15 16-21-5 1-8 4-11 7l-7 1-4-4 2-7 13-13 1-8 8 6c9-1 15 3 18 10 3 7 1 14-3 22-2 5-2 9-1 16H32Z"/><circle cx="54" cy="31" r="2.8" fill="#f5f5f5"/></svg>';
export function managementPage({profile,csrf,message,deleted=false}={}){
  const hidden=csrf?'<input type="hidden" name="csrf" value="'+escape(csrf)+'">':'';
  const count=n=>Number.isSafeInteger(n)&&n>=0?n.toLocaleString('en-US'):'0';
  const logged=csrf!==undefined;
  const body=profile? `
    <p class="sub">Manage only the OpenChess profile signed in here. Your connected assistants use the same verified profile when the provider supplies the same identity.</p>
    <section aria-label="Saved activity" class="stats">
      <div><strong>${count(profile.counts?.games)}</strong><span>Saved games</span></div>
      <div><strong>${count(profile.counts?.practice)}</strong><span>Practice attempts</span></div>
      <div><strong>${count(profile.counts?.lines)}</strong><span>Repertoire lines</span></div>
    </section>
    <section><h2>Your data</h2><p>Download the private records saved in this profile, including learning evidence. Keep the file somewhere only you can access.</p>
      <form method="post" action="/account/manage/export">${hidden}<button class="primary" type="submit">Download my data</button></form></section>
    <section><h2>Delete profile</h2><p>Remove your games, learning history and preferences from the current OpenChess database. This does not delete your identity-provider account or copies already exported; earlier backups follow the operator's deletion policy.</p>
      <form method="post" action="/account/manage/erase">${hidden}<label for="confirm">Type <strong>DELETE MY OPENCHESS PROFILE</strong> to confirm</label><input id="confirm" name="confirm" required maxlength="27" autocomplete="off" spellcheck="false"><button class="danger" type="submit">Delete my profile</button></form></section>
  ` : logged ? '<p>No saved profile for this identity. You can continue anonymously or create a profile in a connected assistant.</p>' :
  `<p class="sub">${deleted?'Your OpenChess profile was removed from the current database.':'Sign in through your identity provider to export or delete your OpenChess profile.'}</p><a class="primary action" href="/account/manage/sign-in">Sign in to manage profile</a>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Manage your OpenChess profile</title><style>
    :root{color-scheme:light dark;--bg:#fff;--surface:#f5f5f5;--rule:#e4e4e7;--ink:#17171a;--sub:#52525b;--focus:#315f9b;--danger:#9e2630}
    @media(prefers-color-scheme:dark){:root{--bg:#000000;--surface:#121212;--rule:#222222;--ink:#FFFFFF;--sub:#A1A1AA;--focus:#719BC1;--danger:#f1a2a2}}
    *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.55 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}
    main{max-width:680px;margin:0 auto;padding:clamp(20px,5vw,44px)}header{display:flex;gap:12px;align-items:center;margin-bottom:22px}.mark{width:40px;height:40px;flex:none}
    h1{font-size:clamp(22px,4vw,29px);line-height:1.15;letter-spacing:-.04em;margin:0}h2{font-size:19px;letter-spacing:-.025em;margin:0 0 8px}
    p{margin:0 0 14px;overflow-wrap:anywhere}.sub,label,.stats span{color:var(--sub);font-size:12px}section{padding:22px 0;border-top:1px solid var(--rule)}
    .stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.stats strong{display:block;font-size:clamp(24px,6vw,36px);line-height:1.2;letter-spacing:-.045em;font-weight:730;overflow-wrap:anywhere}
    input,button,.action{min-height:44px;border:1px solid var(--rule);font:inherit;border-radius:8px;padding:9px 14px}button,.action{font-weight:650;cursor:pointer;text-decoration:none}
    button:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid var(--focus);outline-offset:2px}.primary{background:var(--ink);color:var(--bg);border-color:var(--ink)}.action{display:inline-flex;align-items:center}
    label{display:block;margin:12px 0 6px}input:not([type=hidden]){width:100%;display:block;margin-bottom:12px;color:var(--ink);background:var(--surface)}.danger{border:1px solid var(--danger);color:var(--danger);background:transparent}
    .signout{border-top:1px solid var(--rule);padding-top:16px}.signout button{background:var(--surface);color:var(--ink)}.notice{padding:10px 14px;background:var(--surface);border-radius:8px;color:var(--ink)}
  </style></head><body><main><header>${icon}<h1>Manage your profile</h1></header>${message?'<p class="notice" role="status">'+escape(message)+'</p>':''}${body}
  ${logged?'<form class="signout" method="post" action="/account/manage/sign-out">'+hidden+'<button type="submit">Sign out of management</button></form>':''}</main></body></html>`;
}
