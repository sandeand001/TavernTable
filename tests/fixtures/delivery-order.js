const http = require('node:http');
const { createHash } = require('node:crypto');

if (typeof process.send !== 'function')
  throw new Error('Delivery-order fixtures require an isolated IPC-enabled host');

const pending = new WeakMap();
const write = http.ServerResponse.prototype.write;
const end = http.ServerResponse.prototype.end;

function record(channel, commandId, request) {
  if (typeof commandId === 'string')
    process.send({
      type: 'fixture-delivery-order',
      channel,
      commandId,
      audienceKey: createHash('sha256')
        .update(request.headers.cookie || '')
        .digest('hex'),
    });
}

function recordEvent(response, chunk) {
  if (response.req.url.split('?')[0] !== '/api/events') return;
  let buffer = (pending.get(response) || '') + chunk.toString().replaceAll('\r\n', '\n');
  let boundary;
  while ((boundary = buffer.indexOf('\n\n')) !== -1) {
    const lines = buffer.slice(0, boundary).split('\n');
    buffer = buffer.slice(boundary + 2);
    const kind = lines
      .find((line) => line.startsWith('event:'))
      ?.slice(6)
      .trim();
    if (!['command-accepted', 'live-presentations'].includes(kind)) continue;
    const payload = JSON.parse(
      lines
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n')
    );
    if (kind === 'command-accepted') record('ack', payload.commandId, response.req);
    else
      for (const presentation of payload.presentations)
        record('motion', presentation.commandId, response.req);
  }
  pending.set(response, buffer);
}

http.ServerResponse.prototype.write = function (chunk, ...args) {
  recordEvent(this, chunk);
  return write.call(this, chunk, ...args);
};

http.ServerResponse.prototype.end = function (chunk, ...args) {
  if (this.req.url.split('?')[0] === '/api/campaigns' && chunk !== undefined) {
    record('body', JSON.parse(chunk.toString()).result?.commandId, this.req);
  }
  pending.delete(this);
  return end.call(this, chunk, ...args);
};
