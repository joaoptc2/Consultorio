import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CHAT_ATTACHMENT_MIME } from '@jornada/shared';
import { auditLogs } from '../db/schema.js';
import { defineModule } from '../modules/types.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { multipart } from '../../test/multipart.js';
import { fileNameForMime, sniffMime } from './mime.js';
import { parseRange } from './routes.js';

const ftyp = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from(`ftyp${brand}`, 'latin1'), Buffer.alloc(8)]);

const SAMPLES = {
  ogg: Buffer.concat([Buffer.from('OggS'), Buffer.from([0, 2]), Buffer.alloc(40, 1)]),
  mp3Id3: Buffer.concat([Buffer.from('ID3'), Buffer.from([4, 0, 0]), Buffer.alloc(40, 1)]),
  mp3Frame: Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(40, 1)]),
  aac: Buffer.concat([Buffer.from([0xff, 0xf1, 0x50, 0x80]), Buffer.alloc(40, 1)]),
  amr: Buffer.concat([Buffer.from('#!AMR\n'), Buffer.alloc(40, 1)]),
  m4a: ftyp('M4A '),
  mp4: ftyp('isom'),
  mp42: ftyp('mp42'),
  gp3: ftyp('3gp4'),
};

describe('media types', () => {
  it('sniffs audio and video from the bytes', () => {
    expect(sniffMime(SAMPLES.ogg)).toBe('audio/ogg');
    expect(sniffMime(SAMPLES.mp3Id3)).toBe('audio/mpeg');
    expect(sniffMime(SAMPLES.mp3Frame)).toBe('audio/mpeg');
    expect(sniffMime(SAMPLES.aac)).toBe('audio/aac');
    expect(sniffMime(SAMPLES.amr)).toBe('audio/amr');
    expect(sniffMime(Buffer.from('#!AMR-WB\n0000000'))).toBe('audio/amr-wb');
    expect(sniffMime(SAMPLES.m4a)).toBe('audio/mp4');
    expect(sniffMime(SAMPLES.gp3)).toBe('video/3gpp');
    expect(sniffMime(SAMPLES.mp4)).toBe('video/mp4');
    expect(sniffMime(SAMPLES.mp42)).toBe('video/mp4');
    // Generic MP4 containers declared as audio (WhatsApp `audio/mp4`, iOS voice memos) are audio.
    expect(sniffMime(SAMPLES.mp4, 'audio/mp4')).toBe('audio/mp4');
    expect(sniffMime(SAMPLES.mp4, 'audio/x-m4a')).toBe('audio/mp4');
    // Images keep winning, unknown ftyp brands and garbage are rejected.
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('image/jpeg');
    expect(sniffMime(ftyp('heic'))).toBe('image/heic');
    expect(sniffMime(ftyp('qt  '))).toBeNull();
    expect(sniffMime(Buffer.from([0xff, 0x00, 0x00]))).toBeNull();
    expect(sniffMime(Buffer.from('<html><script>'))).toBeNull();
  });

  it('names files with an extension of the sniffed type', () => {
    expect(fileNameForMime('voz.opus', 'audio/ogg')).toBe('voz.opus');
    expect(fileNameForMime('audio', 'audio/ogg')).toBe('audio.ogg');
    expect(fileNameForMime('clip.mov', 'video/mp4')).toBe('clip.mp4');
    expect(fileNameForMime('nota.m4a', 'audio/mp4')).toBe('nota.m4a');
    expect(fileNameForMime('video.3gp', 'video/3gpp')).toBe('video.3gp');
    expect(fileNameForMime('musica.html', 'audio/mpeg')).toBe('musica.mp3');
  });

  it('parses single byte ranges', () => {
    expect(parseRange(undefined, 100)).toBeNull();
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 });
    expect(parseRange('bytes=100-', 100)).toBe('unsatisfiable');
    expect(parseRange('bytes=9-1', 100)).toBe('unsatisfiable');
    expect(parseRange('bytes=0-1,5-6', 100)).toBeNull();
    expect(parseRange('items=0-1', 100)).toBeNull();
    expect(parseRange('bytes=0-9', 100, '"old"', '"new"')).toBeNull();
    expect(parseRange('bytes=0-9', 100, '"new"', '"new"')).toEqual({ start: 0, end: 9 });
  });
});

describe('chat attachment uploads (audio / video) and ranged downloads', () => {
  const chatT = defineModule({
    key: 'chat',
    settingsSchema: z.object({}).prefault({}),
    filePurposes: { 'chat.attachment': { allowedMimes: CHAT_ATTACHMENT_MIME } },
  });
  const journeyT = defineModule({ key: 'journey', settingsSchema: z.object({}).prefault({}) });
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ modules: [journeyT, chatT], rateLimit: false });
  });
  afterAll(async () => {
    await t.close();
  });

  async function upload(user: { id: string; tenantId: string; role: string }, purpose: string, filename: string, content: Buffer, contentType: string) {
    const form = await multipart([
      { name: 'purpose', value: purpose },
      { name: 'file', filename, content, contentType },
    ]);
    return t.app.inject({ method: 'POST', url: '/api/files', headers: { ...(await t.login(user)), ...form.headers }, payload: form.payload });
  }

  it('accepts audio/video only for chat attachments, by sniffed type', async () => {
    const tenant = await t.factory.tenant({ modules: ['chat', 'journey'] });
    const patient = await t.factory.patient(tenant);

    const cases: [string, Buffer, string, string][] = [
      ['voz.ogg', SAMPLES.ogg, 'audio/ogg; codecs=opus', 'audio/ogg'],
      ['musica.mp3', SAMPLES.mp3Id3, 'audio/mpeg', 'audio/mpeg'],
      ['nota.m4a', SAMPLES.m4a, 'audio/x-m4a', 'audio/mp4'],
      ['audio.mp4', SAMPLES.mp4, 'audio/mp4', 'audio/mp4'],
      ['raw.aac', SAMPLES.aac, 'audio/aac', 'audio/aac'],
      ['voz.amr', SAMPLES.amr, 'audio/amr', 'audio/amr'],
      ['video.mp4', SAMPLES.mp4, 'video/mp4', 'video/mp4'],
      ['video.3gp', SAMPLES.gp3, 'video/3gpp', 'video/3gpp'],
    ];
    for (const [name, bytes, declared, expected] of cases) {
      const res = await upload(patient, 'chat.attachment', name, bytes, declared);
      expect({ name, status: res.statusCode, mime: res.json().mime }).toEqual({ name, status: 201, mime: expected });
    }

    // Same audio is not an exam (journey keeps images + PDF), and lying about the type does not help.
    const exam = await upload(patient, 'journey.exam', 'voz.ogg', SAMPLES.ogg, 'audio/ogg');
    expect(exam.statusCode).toBe(415);
    expect(exam.json().error.message).toBe('Tipo de arquivo não permitido. Envie uma imagem ou PDF.');
    const html = await upload(patient, 'chat.attachment', 'voz.ogg', Buffer.from('<html><body>oi</body></html>'), 'audio/ogg');
    expect(html.statusCode).toBe(415);
    expect(html.json().error.message).toBe('Tipo de arquivo não permitido. Envie uma imagem, PDF, áudio ou vídeo.');
  });

  it('serves byte ranges (206) for media players and audits the download once', async () => {
    const tenant = await t.factory.tenant({ modules: ['chat', 'journey'] });
    const patient = await t.factory.patient(tenant);
    const staff = await t.factory.staff(tenant);
    const bytes = Buffer.concat([SAMPLES.mp4, Buffer.alloc(200, 7)]);
    const up = await upload(patient, 'chat.attachment', 'video.mp4', bytes, 'video/mp4');
    const id = up.json().id as string;
    const headers = await t.login(staff);

    const full = await t.app.inject({ method: 'GET', url: `/api/files/${id}`, headers });
    expect(full.statusCode).toBe(200);
    expect(full.headers['accept-ranges']).toBe('bytes');
    expect(full.rawPayload.length).toBe(bytes.length);

    const first = await t.app.inject({ method: 'GET', url: `/api/files/${id}`, headers: { ...headers, range: 'bytes=0-1' } });
    expect(first.statusCode).toBe(206);
    expect(first.headers['content-range']).toBe(`bytes 0-1/${bytes.length}`);
    expect(first.headers['content-length']).toBe('2');
    expect([...first.rawPayload]).toEqual([0, 0]);

    const tail = await t.app.inject({ method: 'GET', url: `/api/files/${id}`, headers: { ...headers, range: 'bytes=-4' } });
    expect(tail.statusCode).toBe(206);
    expect([...tail.rawPayload]).toEqual([7, 7, 7, 7]);

    const bad = await t.app.inject({ method: 'GET', url: `/api/files/${id}`, headers: { ...headers, range: `bytes=${bytes.length}-` } });
    expect(bad.statusCode).toBe(416);
    expect(bad.headers['content-range']).toBe(`bytes */${bytes.length}`);

    const audits = await t.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'file.download'), eq(auditLogs.entityId, id)));
    // Full GET + first range only (the tail range is the player seeking).
    expect(audits).toHaveLength(2);
  });
});
