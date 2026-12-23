/** Browser-only exercise of the private loopback fixture. No real account or remote endpoint. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { launch } from 'puppeteer-core';

export async function checkRemoteJobUi({ http, poll, runPath, origin, fixture, brief, outage, approval, counters, restart, backOnline, verifyBackground }) {
  const executablePath = process.env.HYPERFRAMES_BROWSER_PATH;
  assert.ok(executablePath);
  const browser = await launch({ executablePath, headless: true, pipe: true,
    args: ['--disable-background-networking', '--disable-extensions', '--disable-sync', '--no-first-run'] });
  const page = await browser.newPage();
  const actions = [], errors = [];
  let runId;
  const screenshot = stage => page.screenshot({ path: join(fixture, `remote-${stage}.png`) });
  const waitButton = () => page.waitForFunction(() => document.body.innerText.includes('job-15') &&
    [...document.querySelectorAll('button')].find(button => button.textContent.trim() === '继续查询进度' && !button.disabled), { timeout: 35_000 });
  const verify = async stage => {
    await page.waitForFunction(() => document.body.innerText.includes('尚未检查') && document.body.innerText.includes('job-15')
      && !document.querySelector('.message-pending,.agent-approval'), { timeout: 35_000 });
    const text = await page.evaluate(() => document.body.innerText);
    assert.doesNotMatch(text, /请求失败|状态待核实|继续查询进度|任务中断|等待外部结果|交付：文字产物|重新生成文本|验收未通过/);
    assert.match(text, /已核对远端链接 · 内容待验收/);
    assert.equal(await page.$$eval('a', links => links.filter(link => link.href === 'https://cdn.example/movie.mp4').length), 1);
    assert.equal(await page.$('.message-retry'), null);
    await screenshot(stage);
  };
  try {
    await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
    await page.setRequestInterception(true);
    page.on('request', req => {
      const url = new URL(req.url());
      const allowed = url.origin === origin || ['about:', 'blob:', 'data:'].includes(url.protocol);
      if (url.origin === origin && req.method() === 'POST') {
        const data = req.postData();
        if (url.pathname === '/api/agent') runId = JSON.parse(data).runId;
        if (runId && url.pathname === runPath(runId)) actions.push(JSON.parse(data).action);
      }
      void (allowed ? req.continue() : req.abort()).catch(() => {});
    });
    page.on('pageerror', error => errors.push(error.name));
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const editor = '[aria-label="Agent 输入"]';
    await page.waitForSelector(editor, { visible: true });
    await page.waitForFunction(() => !document.querySelector('.agent-project-select .select-menu-trigger:disabled'));
    await page.click('button[aria-label="新对话"]');
    await page.click(editor);
    await page.keyboard.type(brief);
    await wait(250);
    await page.keyboard.press('Enter');
    if (approval) {
      const selector = '.agent-approval button.approve:not(:disabled)';
      await page.waitForSelector(selector, { visible: true });
      const before = counters();
      assert.deepEqual([before.writes, before.reads], [0, 0]);
      await page.click(selector);
      await verify('approved');
      await wait(1000);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await verify('approved-reload');
      const final = await http(runPath(runId));
      assert.equal(final.run.state, 'succeeded');
      const { writes, reads, modelCalls } = counters();
      assert.deepEqual([writes, reads, modelCalls], [1, 3, before.modelCalls]);
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ ui: true, approval, writes, reads, modelCallsOnResume: modelCalls - before.modelCalls, state: final.run.state }));
      return;
    }
    await poll(counters, data => runId && data.reads > 0, 'no initial progress lookup', 30_000);
    const path = runPath(runId);
    if (verifyBackground) {
      const before = counters();
      assert.ok(before.reads < 6);
      await page.close();
      await verifyBackground(path, before.modelCalls);
      assert.deepEqual(actions, []);
      assert.deepEqual(errors, []);
      return;
    }
    const pending = await http(path);
    assert.equal(pending.run.checkpoint.toolName, 'clipforge__get_task_status');
    const before = counters();
    await restart();
    if (outage) {
      await waitButton();
      const again = await http(path);
      assert.equal(again.run.state, 'interrupted');
      assert.equal(again.run.mcpJobAvailable, true);
      assert.equal(again.run.mcpJobAutoResumeAvailable, undefined);
      assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /请求失败|任务中断/);
      await screenshot('pending');
      await wait(1000);
      await page.reload({ waitUntil: 'domcontentloaded' });
      const button = await waitButton();
      assert.match(await page.$eval('.message-retry', element => element.textContent), /查询原任务/);
      await screenshot('pending-reload');
      assert.deepEqual(actions, ['resume_mcp_job']);
      backOnline();
      if (process.argv.includes('--message-query')) await page.click('.message-retry');
      else await button.asElement().click();
    }
    await verify('done');
    await wait(1000);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await verify('reload');
    const final = await http(path);
    assert.equal(final.run.state, 'succeeded');
    assert.equal(final.run.verificationSummary.verifiedReadbacks, 1);
    assert.match(final.result.message, /https:\/\/cdn\.example\/movie\.mp4/);
    assert.deepEqual(actions, outage ? ['resume_mcp_job', 'resume_interrupted'] : ['resume_mcp_job']);
    const { writes, reads, modelCalls } = counters();
    assert.equal(writes, 1);
    assert.equal(modelCalls, before.modelCalls);
    assert.ok(outage ? reads >= 5 && reads <= 8 : reads === 2);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ui: true, outage, actions, writes, reads, modelCallsOnResume: modelCalls - before.modelCalls, state: final.run.state }));
  } catch (error) {
    if (!page.isClosed()) await screenshot('error');
    console.log(JSON.stringify({ actions, ...counters(), errors }));
    throw error;
  } finally { await browser.close(); }
}
