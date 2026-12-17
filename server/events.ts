import type { ServerResponse } from 'node:http';
import type { Annotation, StudioEvent } from '../shared/index.ts';
import pkg from '../package.json' with { type: 'json' };

function encode(event: StudioEvent) {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export class StudioEvents {
  private clients = new Map<ServerResponse, string | null>();

  get size() {
    return this.clients.size;
  }

  subscribe(res: ServerResponse, project: string | null) {
    if (res.destroyed) return;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    this.clients.set(res, project);
    const timer = setInterval(() => res.write(': ping\n\n'), 25_000);
    res.once('close', () => {
      clearInterval(timer);
      this.clients.delete(res);
    });
    res.write(encode({ type: 'hello', serverVersion: pkg.version }));
  }

  changed(projectId: string, annotation: Annotation) {
    const message = encode({ type: 'annotation.changed', projectId, annotation });
    for (const [res, project] of this.clients) {
      if (project === null || project === projectId) res.write(message);
    }
  }
}
