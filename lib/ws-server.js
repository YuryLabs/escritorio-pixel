'use strict';

// Servidor WebSocket minimo, so com modulos nativos do Node, para o iPad
// receber os chats. Fala o basico do RFC 6455: handshake, quadros de texto,
// ping/pong e fechamento. Nao instala pacote nenhum.

const crypto = require('crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 64 * 1024;

function acceptKey(key) {
  return crypto.createHash('sha1').update(key + GUID).digest('base64');
}

class Client {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.parts = [];
    this.partsSize = 0;
    this.closed = false;
    this.onmessage = null;
    this.onclose = null;
    socket.setNoDelay(true);
    socket.on('data', (chunk) => this.receive(chunk));
    socket.on('close', () => this.finish());
    socket.on('error', () => this.finish());
  }

  send(text) {
    if (this.closed) return;
    this.sendFrame(0x1, Buffer.from(text, 'utf8'));
  }

  close(code) {
    if (this.closed) return;
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code || 1000, 0);
    this.sendFrame(0x8, payload);
    this.socket.end();
    this.finish();
  }

  finish() {
    if (this.closed) return;
    this.closed = true;
    if (this.onclose) this.onclose();
  }

  sendFrame(opcode, payload) {
    if (this.socket.destroyed) return;
    const length = payload.length;
    let header;
    if (length < 126) {
      header = Buffer.from([0x80 | opcode, length]);
    } else if (length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(length), 2);
    }
    this.socket.write(Buffer.concat([header, payload]));
  }

  receive(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    for (;;) {
      const frame = this.readFrame();
      if (!frame || this.closed) return;
      if (frame.opcode === 0x8) {
        this.close(1000);
        return;
      }
      if (frame.opcode === 0x9) {
        this.sendFrame(0xa, frame.payload);
        continue;
      }
      if (frame.opcode === 0xa) continue;
      // Texto, em um quadro so ou em pedacos (opcode 0 = continuacao). Cada
      // quadro ja vem capped em readFrame; sem teto tambem no total montado, um
      // cliente malvado mandaria infinitos quadros de continuacao pequenos e
      // guardaria RAM sem fim aqui. Mesma saida do quadro grande: 1009.
      this.parts.push(frame.payload);
      this.partsSize += frame.payload.length;
      if (this.partsSize > MAX_PAYLOAD) {
        this.close(1009);
        return;
      }
      if (!frame.fin) continue;
      const data = Buffer.concat(this.parts);
      this.parts = [];
      this.partsSize = 0;
      if (this.onmessage) this.onmessage(data.toString('utf8'));
    }
  }

  readFrame() {
    const buffer = this.buffer;
    if (buffer.length < 2) return null;
    const fin = (buffer[0] & 0x80) !== 0;
    const opcode = buffer[0] & 0x0f;
    const masked = (buffer[1] & 0x80) !== 0;
    let length = buffer[1] & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (buffer.length < 4) return null;
      length = buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buffer.length < 10) return null;
      const big = buffer.readBigUInt64BE(2);
      if (big > BigInt(MAX_PAYLOAD)) {
        this.close(1009);
        return null;
      }
      length = Number(big);
      offset = 10;
    }
    // Todo cliente precisa mascarar o que envia.
    if (!masked) {
      this.close(1002);
      return null;
    }
    if (length > MAX_PAYLOAD) {
      this.close(1009);
      return null;
    }
    if (buffer.length < offset + 4 + length) return null;
    const mask = buffer.subarray(offset, offset + 4);
    const payload = Buffer.alloc(length);
    for (let i = 0; i < length; i++) payload[i] = buffer[offset + 4 + i] ^ mask[i & 3];
    this.buffer = buffer.subarray(offset + 4 + length);
    return { fin: fin, opcode: opcode, payload: payload };
  }
}

// Liga o WebSocket a um servidor HTTP ja existente, no caminho `path`.
function attach(server, path, onConnection) {
  server.on('upgrade', (request, socket) => {
    let pathname;
    try {
      pathname = new URL(request.url, 'http://localhost').pathname;
    } catch (error) {
      socket.destroy();
      return;
    }
    const key = request.headers['sec-websocket-key'];
    const upgrade = String(request.headers.upgrade || '').toLowerCase();
    if (pathname !== path || !key || upgrade !== 'websocket' || request.headers['sec-websocket-version'] !== '13') {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    socket.write([
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      'Sec-WebSocket-Accept: ' + acceptKey(key),
      '',
      ''
    ].join('\r\n'));
    onConnection(new Client(socket));
  });
}

module.exports = { attach: attach };
