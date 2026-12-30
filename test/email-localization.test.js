const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {
  FOUNDER_CHECKOUT, selectedDesks, emailText, makeSpanishRecord,
  validateSpanish, generateSpanish, spanishEmailSection
} = require("../email-localization");
const { buildEmailHTML, buildSubject, sendDigest } = require("../send-digest");

const briefing = {
  generated: "2026-12-29T08:00:00.000Z",
  date: "Tuesday, 29 December 2026",
  riskIndex: 52,
  riskIndexPrev: 48,
  marketRegime: { tone: "CAUTIOUS" },
  regionSignals: { europe: "MIXED", spain: "NEUTRAL", privateMarkets: "SELECTIVE" },
  executivePulse: [{ title: "Test signal", text: "A €100 cost could rise by 2% if the scenario occurs.", signal: "watch" }],
  globalBriefing: "In this fictional example, the analyst considers a 2% change possible, not certain.",
  marketOpen: "Watch the published figures.",
  catalysts: [{ title: "Example release", time: "15:00", impact: "MEDIUM" }],
  categories: {
    macro: {
      label: "Macro & Central Banks", items: [
        { headline: "Fictional rate unchanged at 4.5%", summary: "Fictional example with 4.5% rate.", signal: "watch" },
        { headline: "Fictional second signal", signal: "neutral" },
        { headline: "This headline stays on the platform", signal: "neutral" }
      ], keyTakeaway: "Monitor the next release."
    }
  },
  houseView: [{ label: "European financing", view: "CAUTIOUS", previousView: "NEUTRAL", direction: "downgraded" }]
};
const textEs = {
  "pulse.0.title": "Señal de ejemplo",
  "pulse.0.text": "Un coste de €100 podría subir un 2% si se produce el escenario.",
  synthesis: "En este ejemplo ficticio, el analista considera posible, no seguro, un cambio del 2%.",
  marketOpen: "Vigilar las cifras publicadas.",
  "catalyst.0": "Publicación de ejemplo",
  "desk.macro.0.title": "Tipo ficticio sin cambios en el 4.5%",
  "desk.macro.summary": "Ejemplo ficticio con un tipo del 4.5%.",
  "desk.macro.1.title": "Segunda señal ficticia",
  "desk.macro.takeaway": "Vigilar la próxima publicación.",
  "house.0": "Financiación europea"
};
const withSpanish = () => ({ ...briefing, emailSpanish: makeSpanishRecord(briefing, textEs) });
const unsubscribe = "https://zrc.example/api/unsubscribe?token=PREVIEW";
const count = (text, substring) => text.split(substring).length - 1;

test("manifest contains precisely the featured English editorial strings", () => {
  assert.deepEqual(Object.keys(emailText(briefing)), Object.keys(textEs));
  assert.equal(selectedDesks(briefing)[0].max, 2);
  assert(!Object.values(emailText(briefing)).includes("This headline stays on the platform"));
});

test("valid translation is tied to canonical edition and exact numeric tokens", () => {
  assert.deepEqual(validateSpanish(briefing, makeSpanishRecord(briefing, textEs)), textEs);
  const changed = { ...briefing, generated: "2026-12-30T08:00:00.000Z" };
  assert.equal(validateSpanish(changed, makeSpanishRecord(briefing, textEs)), null);
  const revised = { ...briefing, globalBriefing: "A revised editorial synthesis." };
  assert.equal(validateSpanish(revised, makeSpanishRecord(briefing, textEs)), null);
  const changedNumber = { ...textEs, synthesis: textEs.synthesis.replace("2%", "12%") };
  assert.equal(validateSpanish(briefing, makeSpanishRecord(briefing, changedNumber)), null);
});

test("rejects incomplete translation, surplus keys, HTML and unchanged English copies", () => {
  const { synthesis, ...incomplete } = textEs;
  for (const bad of [incomplete, { ...textEs, invented: "No" },
    { ...textEs, marketOpen: "<img src=x onerror=alert(1)>" },
    emailText(briefing), { ...textEs, marketOpen: "Visita https://example.com" }]) {
    assert.equal(validateSpanish(briefing, makeSpanishRecord(briefing, bad)), null);
  }
});

test("one translation request carries only editorial strings, no subscriber data", async () => {
  let calls = 0;
  const before = JSON.stringify(briefing);
  const record = await generateSpanish(briefing, {
    apiKey: "TEST_KEY",
    fetchImpl: async (url, opts) => {
      calls++;
      assert.equal(url, "https://api.anthropic.com/v1/messages");
      const payload = JSON.parse(opts.body);
      assert.deepEqual(JSON.parse(payload.messages[0].content), emailText(briefing));
      assert(!opts.body.includes("TEST_KEY"));
      return { ok: true, json: async () => ({ stop_reason: "end_turn", content:[{type:"text",text:JSON.stringify(textEs)}] }) };
    }
  });
  assert.equal(calls, 1);
  assert.deepEqual(validateSpanish(briefing, record), textEs);
  assert.equal(JSON.stringify(briefing), before);
  assert.equal(await generateSpanish({ ...briefing, degraded: true }, { apiKey:"test", fetchImpl:async()=>{ throw Error("not called"); } }), null);
});

test("a truncated translation is rejected; no invented fallback", async () => {
  await assert.rejects(() => generateSpanish(briefing, {
    apiKey: "test",
    fetchImpl: async () => ({ ok: true, json: async () => ({ stop_reason: "max_tokens", content: [] }) })
  }), /incomplete/);
  assert.match(spanishEmailSection(briefing), /traducción de esta edición no está disponible/);
});

test("bilingual email preserves original signals, clear subscription terms and unsubscribe", () => {
  const issue = withSpanish();
  const email = buildEmailHTML(issue, "<Luis>", unsubscribe);
  assert.match(email, /ES · Morning Intelligence/);
  assert.match(email, /EN · Morning Intelligence/);
  assert.match(email, /Un coste de €100 podría subir un 2%/);
  assert.match(email, /A €100 cost could rise by 2%/);
  assert.match(email, /15 días gratis, 0 € hoy/);
  assert.match(email, /free for 15 days, €0 today/);
  assert.match(email, /29 €\/mes más los impuestos aplicables/);
  assert.match(email, /€29\/month plus applicable taxes/);
  assert.match(email, /renueva automáticamente/);
  assert.match(email, /renews automatically/);
  assert.equal(count(email, FOUNDER_CHECKOUT), 1);
  assert.equal(count(email, unsubscribe), 1);
  assert.match(email, /Darme de baja \/ Unsubscribe/);
  assert.match(email, /&lt;Luis&gt;/);
  assert.match(email, /FULL BRIEFING/);
  assert.match(email, /ES\/EN|ES · Morning/);
  assert.match(buildSubject(issue), /ES\/EN/);
  assert(!buildSubject(briefing).includes("ES/EN"));
  assert(Buffer.byteLength(email) < 100 * 1024);
});

test("archived English-only editions still render and expose the truthful offer", () => {
  const archived = JSON.parse(fs.readFileSync("data.json", "utf8"));
  const email = buildEmailHTML(archived, "", unsubscribe);
  assert.match(email, /La traducción de esta edición no está disponible/);
  assert.match(email, /FULL BRIEFING/);
  assert.equal(count(email, FOUNDER_CHECKOUT), 1);
  assert.equal(count(email, unsubscribe), 1);
  assert(Buffer.byteLength(email) < 100 * 1024);
});

test("dry-run entry renders only local preview, never calls subscribers or delivery", async t => {
  const originalDryRun = process.env.DRY_RUN;
  process.env.DRY_RUN = "1";
  t.after(() => {
    if (originalDryRun == null) delete process.env.DRY_RUN;
    else process.env.DRY_RUN = originalDryRun;
  });
  t.mock.method(fs, "existsSync", path => path === "data.json");
  t.mock.method(fs, "readFileSync", () => JSON.stringify(withSpanish()));
  let created;
  t.mock.method(fs, "writeFileSync", (path, html) => { created = { path, html }; });
  t.mock.method(global, "fetch", async () => { throw Error("Dry run must not use network"); });
  await sendDigest();
  assert.equal(created.path, "email-preview.html");
  assert.match(created.html, /ES · Morning Intelligence/);
  assert.match(created.html, /token=PREVIEW/);
  assert.equal(count(created.html, FOUNDER_CHECKOUT), 1);
});
