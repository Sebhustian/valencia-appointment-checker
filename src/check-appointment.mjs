import { chromium } from 'playwright';

const START_URL = 'https://icp.administracionelectronica.gob.es/icpplus/index.html';
const PROCEDURE = 'POLICÍA-TOMA DE HUELLAS (EXPEDICIÓN DE TARJETA) INICIAL, RENOVACIÓN, DUPLICADO Y LEY 14/2013';
const REQUIRED = ['ICP_NIE', 'ICP_FULL_NAME', 'ICP_NATIONALITY', 'ICP_PHONE', 'ICP_EMAIL'];
const SECRET_VALUES = REQUIRED.map((key) => process.env[key]).filter(Boolean);
let currentStage = 'startup';

class StopRun extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function safeLog(message) {
  let output = String(message);
  for (const value of SECRET_VALUES) {
    if (value) output = output.split(value).join('[redacted]');
  }
  process.stdout.write(`${output}\n`);
}

function normalize(text) {
  return String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

async function bodyText(page) {
  return await page.locator('body').innerText({ timeout: 5000 }).catch(() => '');
}

async function hasCaptcha(page, text) {
  if (/captcha|recaptcha|hcaptcha|verificacion de seguridad/i.test(text)) return true;
  return (await page.locator('iframe[src*="captcha" i], iframe[title*="captcha" i]').count()) > 0;
}

async function openPortal(page) {
  const attempts = 2;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    currentStage = 'opening ICP+ portal';
    try {
      const response = await page.goto(START_URL, { waitUntil: 'commit', timeout: 60000 });
      if (response && response.status() >= 400) {
        throw new StopRun('PORTAL_HTTP_ERROR', `ICP+ returned HTTP ${response.status()}.`);
      }
      await page.locator('#form').waitFor({ state: 'visible', timeout: 30000 });
      const text = await bodyText(page);
      if (/requested url was rejected|request rejected/i.test(text)) {
        throw new StopRun('PORTAL_REJECTED', 'ICP+ rejected the request.');
      }
      if (await hasCaptcha(page, text)) {
        throw new StopRun('CAPTCHA', 'CAPTCHA detected; stopping for manual completion.');
      }
      return text;
    } catch (error) {
      if (error instanceof StopRun || error?.name !== 'TimeoutError' || attempt === attempts) throw error;
      safeLog('ICP+ page load timed out after 60 seconds; retrying once.');
      await page.waitForTimeout(2000).catch(() => {});
    }
  }
  throw new Error('ICP+ could not be opened.');
}

async function clickId(page, id) {
  const control = page.locator(`#${id}`);
  await control.waitFor({ state: 'visible', timeout: 10000 });
  await control.click();
}

function looksLikeDateOrTime(text) {
  return /(?:\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[:.]\d{2}\b)/.test(text);
}

function dateTimeKey(text) {
  const value = String(text);
  const iso = value.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}${iso[2]}${iso[3]}${timeDigits(value)}`;
  const local = value.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);
  if (local) {
    let year = local[3] ?? String(new Date().getFullYear());
    if (year.length === 2) year = `20${year}`;
    return `${year.padStart(4, '0')}${local[2].padStart(2, '0')}${local[1].padStart(2, '0')}${timeDigits(value)}`;
  }
  return `99999999${timeDigits(value)}`;
}

function timeDigits(text) {
  const time = String(text).match(/\b(\d{1,2})[:.](\d{2})\b/);
  return time ? `${time[1].padStart(2, '0')}${time[2]}` : '0000';
}

async function selectEarliestVisibleSlot(page) {
  const candidates = [];

  const selects = await page.locator('select:visible').all();
  for (const select of selects) {
    const options = await select.locator('option').evaluateAll((els) => els.map((el) => ({
      value: el.value,
      text: (el.textContent || '').trim(),
      disabled: el.disabled,
    })));
    for (const option of options) {
      if (!option.value || option.disabled || !looksLikeDateOrTime(option.text)) continue;
      candidates.push({ kind: 'select', control: select, value: option.value, text: option.text });
    }
  }

  const radios = await page.locator('input[type="radio"]:visible').all();
  for (const radio of radios) {
    const label = await radio.evaluate((el) => {
      const byFor = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
      return (byFor?.innerText || el.closest('label')?.innerText || '').trim();
    });
    if (looksLikeDateOrTime(label) && await radio.isEnabled()) candidates.push({ kind: 'radio', control: radio, text: label });
  }

  const buttons = await page.locator('button:visible, a:visible').all();
  for (const button of buttons) {
    const label = (await button.innerText().catch(() => '')).trim();
    if (looksLikeDateOrTime(label) && await button.isEnabled().catch(() => false)) candidates.push({ kind: 'button', control: button, text: label });
  }

  if (!candidates.length) return false;
  candidates.sort((a, b) => dateTimeKey(a.text).localeCompare(dateTimeKey(b.text)));
  const first = candidates[0];
  if (first.kind === 'select') await first.control.selectOption(first.value);
  else await first.control.click();
  safeLog('Selected the earliest visible appointment option.');
  return true;
}

async function fillContactFields(page) {
  const mappings = [
    { pattern: /telefono|movil|phone/i, value: process.env.ICP_PHONE },
    { pattern: /correo|email|e-mail/i, value: process.env.ICP_EMAIL },
  ];
  const fields = await page.locator('input:visible').all();
  for (const field of fields) {
    const id = await field.getAttribute('id') ?? '';
    const name = await field.getAttribute('name') ?? '';
    const type = await field.getAttribute('type') ?? '';
    const labelText = await field.evaluate((el) => {
      const label = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
      return (label?.innerText || el.getAttribute('aria-label') || '').trim();
    });
    const hint = `${id} ${name} ${type} ${labelText}`;
    const mapping = mappings.find((item) => item.pattern.test(hint));
    if (mapping && mapping.value && !(await field.inputValue().catch(() => ''))) {
      await field.fill(mapping.value);
    }
  }
}

async function clickNext(page) {
  const names = [/^continuar$/i, /^siguiente$/i, /^aceptar$/i, /^solicitar cita$/i, /^confirmar$/i, /^reservar cita$/i, /^reservar$/i];
  for (const name of names) {
    const buttons = page.getByRole('button', { name });
    const count = await buttons.count();
    if (count === 1 && await buttons.first().isVisible() && await buttons.first().isEnabled()) {
      await buttons.first().click();
      return true;
    }
  }
  return false;
}

async function disableFutureRuns() {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const workflow = process.env.GITHUB_WORKFLOW_FILE;
  if (!token || !repo || !workflow) return;
  const response = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/disable`, {
    method: 'PUT',
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!response.ok) safeLog('Could not automatically disable future runs after booking.');
  else safeLog('Future scheduled runs disabled after booking.');
}

async function handleAvailableAppointments(page) {
  for (let step = 0; step < 6; step += 1) {
    const text = await bodyText(page);
    const normalized = normalize(text);
    if (await hasCaptcha(page, text)) throw new StopRun('CAPTCHA', 'CAPTCHA detected; stopping for manual completion.');

    if (/cita (?:confirmada|reservada)|reserva (?:confirmada|realizada)|justificante de la cita/.test(normalized)) {
      safeLog('Appointment booking confirmed.');
      await disableFutureRuns();
      return;
    }

    const terms = page.locator('input[type="checkbox"]:visible');
    const checkboxCount = await terms.count();
    for (let i = 0; i < checkboxCount; i += 1) {
      const checkbox = terms.nth(i);
      const id = await checkbox.getAttribute('id') ?? '';
      const label = id ? await page.locator(`label[for="${CSS.escape(id)}"]`).innerText().catch(() => '') : '';
      if (/acepto|condiciones|terminos|proteccion de datos/i.test(label)) {
        throw new StopRun('TERMS', 'The portal requires accepting terms; stopped for user review.');
      }
    }

    await fillContactFields(page);
    const selected = await selectEarliestVisibleSlot(page);
    const next = await clickNext(page);
    if (!selected && !next) break;
    await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
  }
  throw new StopRun('UNRECOGNIZED_AVAILABLE_FLOW', 'Availability appeared, but the booking page was not recognized; stopped without confirming an appointment.');
}

async function main() {
  currentStage = 'checking required secrets';
  for (const key of REQUIRED) {
    if (!process.env[key]) throw new StopRun('MISSING_SECRET', `Required Actions secret is missing: ${key}`);
  }
  currentStage = 'starting browser';
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ locale: 'es-ES' });
    page.setDefaultTimeout(15000);
    page.setDefaultNavigationTimeout(60000);
    let text = await openPortal(page);

    currentStage = 'selecting Valencia';
    await page.locator('#form').selectOption({ label: 'Valencia' });
    await clickId(page, 'btnAceptar');
    currentStage = 'selecting any police office and fingerprint procedure';
    await page.locator('#sede').selectOption({ label: 'Cualquier oficina' });
    await page.locator('[id="tramiteGrupo[0]"]').selectOption({ label: PROCEDURE });
    await clickId(page, 'btnAceptar');
    currentStage = 'opening no-Cl@ve path';
    await page.locator('#btnEntrar').waitFor({ state: 'visible', timeout: 10000 });
    await clickId(page, 'btnEntrar');
    currentStage = 'entering and submitting identity';
    await page.locator('#txtIdCitado').fill(process.env.ICP_NIE);
    await page.locator('#txtDesCitado').fill(process.env.ICP_FULL_NAME);
    await page.locator('#txtPaisNac').selectOption({ label: process.env.ICP_NATIONALITY });
    await clickId(page, 'btnEnviar');
    currentStage = 'requesting appointment availability';
    await clickId(page, 'btnEnviar');

    currentStage = 'reading appointment availability';
    text = await bodyText(page);
    if (/requested url was rejected|request rejected/i.test(text)) throw new StopRun('PORTAL_REJECTED', 'ICP+ rejected the request.');
    if (await hasCaptcha(page, text)) throw new StopRun('CAPTCHA', 'CAPTCHA detected; stopping for manual completion.');
    if (/no hay citas disponibles para la reserva sin cl@ve/i.test(text)) {
      safeLog('No appointment is currently available through the no-Cl@ve route.');
      return;
    }
    currentStage = 'handling available appointment flow';
    await handleAvailableAppointments(page);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  if (error instanceof StopRun) {
    safeLog(`${error.code} at ${currentStage}: ${error.message}`);
    process.exitCode = error.code === 'MISSING_SECRET' ? 1 : 2;
    return;
  }
  safeLog(`Run stopped at stage: ${currentStage} (error type: ${error?.name ?? 'unknown'}).`);
  process.exitCode = 2;
});
