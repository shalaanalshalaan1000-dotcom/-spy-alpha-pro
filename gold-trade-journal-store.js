import fs from 'node:fs';
import path from 'node:path';

export function readTradeJournal(filePath) {
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return { ok: true, data };
  } catch (error) {
    return { ok: false, missing: error?.code === 'ENOENT', error: error?.message || String(error) };
  }
}

export function writeTradeJournal(filePath, payload) {
  try {
    const directory = path.dirname(filePath);
    fs.mkdirSync(directory, { recursive: true });
    const temporaryPath = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(temporaryPath, filePath);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}
