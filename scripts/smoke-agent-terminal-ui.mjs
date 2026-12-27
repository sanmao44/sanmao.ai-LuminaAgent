/** Browser scenarios for smoke-agent-project-retest.mjs --ui. Only use with its isolated fixture. */
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { launch } from 'puppeteer-core';

export async function checkTerminalUi({ origin, mode, brief, projectDirectory, fixture }) {
  const executablePath = process.env.HYPERFRAMES_BROWSER_PATH;
  assert.ok(executablePath, 'Set HYPERFRAMES_BROWSER_PATH to a local Chromium executable.');
  const browser = await launch({ executablePath, headless: true, pipe: true,
    args: ['--disable-background-networking', '--disable-extensions', '--disable-sync', '--no-first-run'] });
  const page = await browser.newPage();
  const pageErrors = [];
  const screenshot = stage => page.screenshot({ path: join(fixture, `terminal-${mode}-${stage}.png`) });
  const approval = '.agent-approval button.approve:not(:disabled)';
  const waitForCard = command => page.waitForFunction((cmd, selector) =>
    document.querySelector('.agent-approval .agent-approval-args code')?.textContent === cmd && document.querySelector(selector),
  { timeout: 30_000 }, command, approval);
  const approve = async command => {
    await waitForCard(command);
    await page.click(approval);
  };
  const readState = () => page.evaluate(() => ({
    commands: Array.from(document.querySelectorAll('.agent-command-step'))
      .filter(step => Array.from(step.querySelectorAll('.agent-command-detail dt'))
        .some(label => label.textContent.trim() === '命令'))
      .map(step => {
        const exitLabel = Array.from(step.querySelectorAll('.agent-command-detail dt'))
          .find(label => label.textContent.trim() === '退出码');
        const exitText = exitLabel?.nextElementSibling?.textContent?.trim();
        return {
          state: step.dataset.state, visible: step.getBoundingClientRect().width > 0,
          command: step.querySelector('summary code')?.textContent,
          exit: exitText && /^-?\d+$/.test(exitText) ? Number(exitText) : null,
        };
      }),
    privateOutput: /private-title|do-not-display|fixture-private/.test(document.body.textContent),
    stale: /等待审批|请确认在选中项目|验收未通过|所有检查均已成功，可以交付/.test(document.body.textContent),
    pending: Boolean(document.querySelector('.message-pending,.agent-approval')),
    overflow: document.documentElement.scrollWidth > innerWidth,
  }));
  try {
    await page.setViewport({ width: 1280, height: 930, deviceScaleFactor: 1 });
    await page.setRequestInterception(true);
    page.on('request', request => {
      const url = new URL(request.url());
      const allowed = url.origin === origin || ['about:', 'blob:', 'data:'].includes(url.protocol);
      void (allowed ? request.continue() : request.abort()).catch(() => {});
    });
    page.on('pageerror', error => pageErrors.push(error.name));
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const editor = '[aria-label="Agent 输入"]';
    await page.waitForSelector(editor, { visible: true });
    await page.waitForFunction(() => !document.querySelector('.agent-project-select .select-menu-trigger:disabled'));
    await page.click('button[aria-label="更多设置"]');
    const workMode = await page.waitForFunction(() => {
      const panel = document.querySelector('[aria-label="Agent 可选设置"]');
      return Array.from(panel?.querySelectorAll('button') || []).find(button => button.textContent.trim() === '工作');
    }, { timeout: 10_000 });
    await workMode.asElement().click();
    await page.waitForFunction(() => {
      const panel = document.querySelector('[aria-label="Agent 可选设置"]');
      const selected = Array.from(panel?.querySelectorAll('button') || []).find(button => button.textContent.trim() === '工作');
      return selected?.getAttribute('aria-pressed') === 'true';
    });
    await page.click('button[aria-label="更多设置"]');
    await page.click('button[aria-label="新工作任务"]');
    await page.waitForFunction(() => !document.querySelector('.agent-command-step,.agent-approval'));
    await page.click('.agent-project-context-trigger');
    await page.click('.agent-project-select .select-menu-trigger');
    const project = await page.waitForFunction(name => Array.from(document.querySelectorAll('.agent-project-menu .select-menu-option'))
      .find(option => option.querySelector('strong')?.textContent === name), { timeout: 10_000 }, basename(projectDirectory));
    await project.asElement().click();
    await page.waitForSelector('.composer-project-context.has-project', { visible: true });
    await page.click(editor);
    await page.keyboard.type(brief);
    await wait(250);
    await page.keyboard.press('Enter');
    const countFile = join(projectDirectory, 'fix-count.txt');
    if (mode === 'reject') {
      await waitForCard('node check.cjs');
      await screenshot('confirm');
      await page.click('.agent-approval button.reject');
      const cancelled = () => page.waitForFunction(() => document.body.innerText.includes('已拒绝本次终端命令，没有执行。') && !document.querySelector('.agent-approval'));
      await cancelled();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await cancelled();
      assert.deepEqual((await readState()).commands, []);
      await assert.rejects(access(countFile), { code: 'ENOENT' });
      assert.deepEqual(pageErrors, []);
      console.log('UI reject: no commands, no approval on reload');
      return;
    }
    if (mode === 'approval') await approve('node check.cjs');
    for (const token of ['TAP version 13', 'ok 1']) {
      await page.waitForFunction(token => {
        const liveOutput = Array.from(document.querySelectorAll('.agent-command-step[data-state=running][open] pre')).some(node => {
          const rect = node.getBoundingClientRect();
          const point = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          return node.innerText.includes(token) && node.contains(point);
        });
        const alreadyCompleted = document.body.innerText.includes('重新执行检查后通过。')
          && !document.querySelector('.message-pending,.agent-approval');
        return liveOutput || alreadyCompleted;
      }, { timeout: 30_000, polling: 90 }, token);
      assert.equal((await readState()).privateOutput, false);
    }
    await screenshot('live');
    if (mode === 'approval') {
      await approve('node --version');
      await approve('node repair.cjs');
      await approve('node check.cjs');
    }
    const expected = ['node check.cjs', ...(mode === 'approval' ? ['node --version'] : []), 'node repair.cjs', 'node check.cjs'];
    const verify = async stage => {
      await page.waitForFunction(() => document.body.innerText.includes('重新执行检查后通过。') && !document.querySelector('.message-pending,.agent-approval'), { timeout: 45_000 });
      await wait(1300);
      const result = await readState();
      assert.deepEqual(result, { commands: expected.map((command, i) => ({ command, state: i ? 'succeeded' : 'failed', visible: true, exit: i ? 0 : 1 })),
        stale: false, pending: false, privateOutput: false, overflow: false });
      await screenshot(stage);
    };
    await verify('done');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await verify('reload');
    const history = await page.$('details.agent-progress-summary');
    if (history && !(await history.evaluate(node => node.open))) await page.click('details.agent-progress-summary > summary');
    await page.waitForFunction(() => document.querySelector('details.agent-progress-summary')?.open === true);
    await page.click('.agent-command-step[data-state=failed] > summary');
    await page.waitForFunction(() => {
      const failed = document.querySelector('.agent-command-step[data-state=failed]');
      return failed?.open === true && Array.from(failed.querySelectorAll('pre')).some(node => node.innerText.includes('# fail 1'));
    }, { timeout: 10_000 });
    await page.click('.agent-command-step[data-state=failed] > summary');
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await verify('mobile');
    assert.equal(await readFile(countFile, 'utf8'), '1');
    assert.deepEqual(pageErrors, []);
    console.log(`UI ${mode}: ${expected.length} commands, repair once, reload and mobile passed`);
  } catch (error) {
    await screenshot('error');
    throw error;
  } finally { await browser.close(); }
}
