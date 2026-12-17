import type { ServerResponse } from 'node:http';
import type { Annotation, StudioEvent } from '../shared/index.ts';
import pkg from '../package.json' with { type: 'json' };

function encode(event: StudioEvent) {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export class StudioEvents {
  private clients = new Map<ServerResponse, { project: string | null; safeWrite: (chunk: string) => void }>();

  get size() {
    return this.clients.size;
  }

  subscribe(res: ServerResponse, project: string | null, release?: () => void) {
    if (res.destroyed || res.writableEnded) return release?.();
    const cleanup = () => {
      clearInterval(timer);
      if (this.clients.delete(res)) release?.();
    };
    const disconnect = () => {
      cleanup();
      res.destroy();
    };
    function safeWrite(chunk: string) {
      if (res.destroyed || res.writableEnded) return cleanup();
      try {
        res.write(chunk);
      } catch {
        disconnect();
      }
    }

    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    const timer = setInterval(() => safeWrite(': ping\n\n'), 25_000);
    timer.unref();
    res.once('close', cleanup);
    res.once('error', disconnect);
    this.clients.set(res, { project, safeWrite });
    safeWrite(encode({ type: 'hello', serverVersion: pkg.version }));
  }

  changed(projectId: string, annotation: Annotation) {
    this.publish({ type: 'annotation.changed', projectId, annotation });
  }

  publish(event: Exclude<StudioEvent, { type: 'hello' }>) {
    const message = encode(event);
    for (const { project, safeWrite } of this.clients.values()) {
      if (project === null || project === event.projectId) safeWrite(message);
    }
  }

  close() {
    for (const res of this.clients.keys()) res.end();
  }
}
