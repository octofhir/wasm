// NODE_PATH can point at an existing playwright-core installation.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const {chromium} = createRequire(import.meta.url)("playwright-core");

const host = process.argv[2] || "http://127.0.0.1:8178/";
const base = new URL(host);
const browser = await chromium.launch({headless:true, executablePath: process.env.CHROME_BIN});
try {
  const page = await browser.newPage({viewport:{width:1280,height:900}, colorScheme:"light"});
  const errors = [], requests = [];
  page.on("pageerror", e=>errors.push(e.message));
  page.on("console", m=>{ if (m.type()==="error") errors.push(m.text()); });
  page.on("request", r=>requests.push([r.method(),r.url()]));
  const field = key => page.locator("#field-" + key);
  const result = async () => {
    await page.locator('#state[data-level="ok"], #state[data-level="error"]').waitFor({timeout:30000});
    const text = await page.locator("#output").textContent();
    try { return JSON.parse(text); } catch { return text; }
  };
  const choose = async tool => {
    await page.locator('nav a[href="#'+tool+'"]').click();
    await page.locator('nav a[aria-current][href="#'+tool+'"]').waitFor();
  };
  const sample = async i => {
    await page.selectOption("#sample",String(i));
    return result();
  };
  const screenshot = async name => {
    if (process.env.SHOTS) await page.screenshot({path:process.env.SHOTS+"/"+name+".png",fullPage:true});
  };
  // Hold the engine request while edits and tool changes arrive. Only
  // the latest request should run once the shared worker is ready.
  const slow = await browser.newPage();
  let workers = 0;
  slow.on("worker",()=>workers++);
  let resume;
  const gate = new Promise(resolve=>{resume=resolve});
  await slow.route("**/*.wasm",async route=>{
    await gate;
    await route.continue().catch(()=>{});
  });
  const started = slow.waitForRequest("**/*.wasm");
  await slow.goto(host);
  await started;
  await slow.selectOption("#sample","1");
  await slow.click('nav a[href="#units"]');
  await slow.fill("#field-value","36");
  await slow.click("#run");
  resume();
  await slow.locator('#state[data-level="ok"]').waitFor();
  assert.equal(JSON.parse(await slow.textContent("#output")).value,10);
  assert.equal(workers,1,"switching tools must reuse the loading worker");
  await slow.close();

  await page.goto(host);
  const names = await result();
  console.log("startup", names, errors);
  assert.deepEqual(names, ["Ari","Kai"]);
  await screenshot("desktop");
  const initial = new Set(requests.map(([,url])=>url));
  assert.deepEqual(await sample(2), ["demo@example.org"]);
  await field("expression").fill("telecom.count()");
  await field("expression").press("Control+Enter");
  assert.deepEqual(await result(), [2]);
  await field("expression").fill("1 +");
  await page.click("#run");
  assert.equal(typeof await result(),"string");
  await field("resource").fill("{");
  await page.click("#run");
  assert.match(await result(), /JSON/);
  await page.click("#reset");
  assert.deepEqual(await result(), ["demo@example.org"]);
  await choose("validate");
  assert.equal((await result()).valid,false);
  assert.equal((await sample(1)).valid,true);
  assert.equal((await sample(2)).valid,false);
  await choose("view");
  assert.equal((await result()).rows.length,2);
  assert.equal((await sample(1)).rows.length,1);
  await choose("units");
  assert.equal((await result()).value,25);
  assert.ok(Math.abs((await sample(1)).value-68)<1e-9);
  assert.equal((await sample(2)).value,0.5);
  assert.equal(typeof await sample(3),"string");
  await sample(0);
  await field("value").fill("36");
  await page.click("#run");
  assert.equal((await result()).value,10);
  await choose("fhirpath");
  await result();
  await choose("units");
  assert.equal(await field("value").inputValue(),"36");
  await page.click("#run");
  assert.equal((await result()).value,10);
  await page.click("summary");
  assert.match(await page.locator("#code").textContent(), /ucumConvert\(36, "km\/h", "m\/s"\)/);
  await page.click("#theme");
  await screenshot("units-dark");
  for (const width of [320,375,768,1024]) {
    await page.setViewportSize({width,height:812});
    for (const key of ["validate","view","fhirpath","units"]) {
      await choose(key);
      if (key !== "units") await result();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,"page overflow at "+width+" "+key);
      if (width===375 && key==="fhirpath") await screenshot("mobile");
    }
  }
  assert.deepEqual(errors,[]);
  for (const [method,url] of requests) {
    const u = new URL(url);
    assert.equal(method,"GET");
    assert.equal(u.origin,base.origin);
    assert.equal(u.search,"");
    assert.ok(u.pathname.startsWith(base.pathname));
    assert.ok(initial.has(url), "unexpected request after editing: " + u.pathname);
  }
  assert.equal(requests.filter(([,url])=>url.endsWith(".wasm")).length,1);
  console.log("All four tools passed. Only initial same-origin assets requested.", initial.size);
} finally {
  await browser.close();
}
