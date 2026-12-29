import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Recorder } from '../src/recordings/recorder.js';

/** The code is synthetic, so without an image it can run on this machine. Build the recorder first. */
export const recordHere: Pick<Recorder, 'record'> = {
  async record(scenario, files) {
    const build = new URL('../../recorder/dist/record.js', import.meta.url).href;
    const { record } = await import(build);
    const folder = await mkdtemp(join(tmpdir(), 'recording-live-'));
    try {
      for (const [path, text] of files) {
        await mkdir(dirname(join(folder, path)), { recursive: true });
        await writeFile(join(folder, path), text);
      }
      const { image, video, ...rest } = await record(scenario, folder);
      return { ...rest, image: Buffer.from(image, 'base64'), video: Buffer.from(video, 'base64') };
    } catch (error) {
      return { error: (error as Error).message };
    } finally {
      await rm(folder, { recursive: true });
    }
  },
};
