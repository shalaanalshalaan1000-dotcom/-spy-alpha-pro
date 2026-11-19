import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const RETENTION_SECONDS = 7 * 24 * 60 * 60;

export function createXauDeliveryStore({
  redisUrl = process.env.TELEGRAM_XAU_DELIVERY_REDIS_URL,
  directory = process.env.TELEGRAM_XAU_DELIVERY_DIR || join(tmpdir(), 'gold-alpha-telegram-delivery')
} = {}) {
  let connection;
  async function redis() {
    if (!connection) {
      connection = (async () => {
        const { createClient } = await import('redis');
        const client = createClient({
          url: redisUrl,
          disableOfflineQueue: true,
          socket: { connectTimeout: 2000, reconnectStrategy: false }
        });
        client.on('error', error => {
          connection = undefined;
          console.warn('[telegram-xau-delivery-store]', error.message);
        });
        await client.connect();
        return client;
      })().catch(error => {
        connection = undefined;
        throw error;
      });
    }
    return connection;
  }

  function key(chat, trade, event) {
    return createHash('sha256').update(JSON.stringify([chat, trade, event])).digest('hex');
  }
  const redisKey = id => 'telegram:xau:delivery:' + id;
  const localPath = id => join(directory, id);

  return {
    async claim(chat, trade, event) {
      const id = key(chat, trade, event);
      if (redisUrl) {
        const client = await redis();
        return await client.set(redisKey(id), 'pending', { NX: true, EX: RETENTION_SECONDS }) === 'OK';
      }
      await mkdir(directory, { recursive: true, mode: 0o700 });
      try {
        const file = await open(localPath(id), 'wx', 0o600);
        await file.close();
        return true;
      } catch (error) {
        if (error.code === 'EEXIST') return false;
        throw error;
      }
    },
    async complete(chat, trade, event, receipt) {
      const id = key(chat, trade, event);
      const value = JSON.stringify(receipt);
      if (redisUrl) {
        const client = await redis();
        await client.set(redisKey(id), value, { XX: true, KEEPTTL: true });
        return;
      }
      const temporary = localPath(id) + '.' + randomUUID();
      try {
        await writeFile(temporary, value, { mode: 0o600 });
        await rename(temporary, localPath(id));
      } finally {
        await unlink(temporary).catch(() => {});
      }
    },
    async read(chat, trade, event) {
      const id = key(chat, trade, event);
      let value;
      if (redisUrl) {
        const client = await redis();
        value = await client.get(redisKey(id));
      } else {
        try {
          value = await readFile(localPath(id), 'utf8');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      return value && value !== 'pending' ? JSON.parse(value) : null;
    },
    async release(chat, trade, event) {
      const id = key(chat, trade, event);
      if (redisUrl) {
        const client = await redis();
        await client.del(redisKey(id));
        return;
      }
      await unlink(localPath(id));
    }
  };
}
