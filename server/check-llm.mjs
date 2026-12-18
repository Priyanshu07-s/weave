const base = process.env.LLM_BASE_URL;
const key = process.env.LLM_API_KEY;
const notes = ["login bug","add dark mode","new pricing page","write docs","fix typo","speed up search"];
const prompt = 'Group these sticky notes into 2-4 columns. Reply with ONLY JSON: {"columns":[{"title":"...","noteIds":["..."]}]}. Notes: ' + JSON.stringify(notes.map((t,i)=>({id:'n'+i,text:t})));
for (const model of ['auto:fast','auto','auto:smart']) {
  const t0 = Date.now();
  try {
    const r = await fetch(base + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ model, temperature: 0.1, messages: [{ role: 'user', content: prompt }] }),
      signal: AbortSignal.timeout(90000),
    });
    const j = await r.json().catch(() => ({}));
    const c = j.choices?.[0]?.message?.content ?? '';
    console.log(model, '| status', r.status, '|', ((Date.now()-t0)/1000).toFixed(1) + 's', '| routed:', JSON.stringify(j._routed_via), '| reply chars:', c.length);
  } catch (e) { console.log(model, '| failed after', ((Date.now()-t0)/1000).toFixed(1) + 's', e.message); }
}
