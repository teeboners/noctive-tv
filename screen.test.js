const test = require('node:test');
const assert = require('node:assert/strict');
const { grpcFrame, grpcReader, imageRequest, videoTrack, tune } = require('./screen');
const { parse } = require('./proto');

test('hands over only the last notice of each batch and joins the ones that arrive split', () => {
  const got = [];
  const read = grpcReader((m) => got.push(m.toString()));
  const [a, b, c] = ['one', 'two', 'three'].map((t) => grpcFrame(Buffer.from(t)));
  read(Buffer.concat([a, b])); // two frames arrived together: the first one no longer exists
  read(c.subarray(0, 6));
  read(c.subarray(6));
  assert.deepEqual(got, ['two', 'three']);
});

test('asks for RGBA with its dimensions and through shared memory, with the path in file format', () => {
  const req = parse(imageRequest({ file: 'C:\\Temp\\tv.raw', height: 720 }));
  const transport = parse(req[6]);
  assert.deepEqual([req[1], req[3], req[4], transport[1], transport[2].toString()], [1, 1280, 720, 1, 'file:///C:/Temp/tv.raw']);
});

test('takes every other frame when Android draws 60 per second, or all of them at a party that asks for 60', (t) => {
  let taken;
  globalThis.MediaStreamTrackGenerator = class { writable = { getWriter: () => ({ async write() { taken++; } }) }; };
  t.after(() => { delete globalThis.MediaStreamTrackGenerator; });
  for (const [fps, expected] of [[undefined, 30], [30, 30], [60, 60]]) {
    const { push } = videoTrack(fps);
    taken = 0;
    for (let i = 0; i < 60; i++) push({ clone() {} }, i * 1000 / 60);
    assert.equal(taken, expected);
  }
});

test('when watching directly, asks for stereo sound at music quality and a sharp picture from the start', () => {
  const offer = ['v=0', 'm=audio 9 UDP/TLS/RTP/SAVPF 111 9', 'a=rtpmap:111 opus/48000/2', 'a=fmtp:111 minptime=10;useinbandfec=1',
    'a=rtpmap:9 G722/8000', 'a=fmtp:9 x=1', 'a=fmtp:1110 y=2',
    'm=video 9 UDP/TLS/RTP/SAVPF 96 97 102', 'a=rtpmap:96 VP8/90000', 'a=rtpmap:97 rtx/90000', 'a=fmtp:97 apt=96',
    'a=rtpmap:102 H264/90000', 'a=fmtp:102 packetization-mode=1;profile-level-id=42e01f', ''].join('\r\n');
  assert.deepEqual(tune(offer).split('\r\n'), ['v=0', 'm=audio 9 UDP/TLS/RTP/SAVPF 111 9', 'a=rtpmap:111 opus/48000/2',
    'a=fmtp:111 minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=128000',
    'a=rtpmap:9 G722/8000', 'a=fmtp:9 x=1', 'a=fmtp:1110 y=2', // the others, untouched
    'm=video 9 UDP/TLS/RTP/SAVPF 96 97 102', 'a=rtpmap:96 VP8/90000', 'a=fmtp:96 x-google-start-bitrate=4000', // no fmtp: one is added
    'a=rtpmap:97 rtx/90000', 'a=fmtp:97 apt=96',
    'a=rtpmap:102 H264/90000', 'a=fmtp:102 packetization-mode=1;profile-level-id=42e01f;x-google-start-bitrate=4000', '']);
  assert.equal(tune('v=0\r\n'), 'v=0\r\n');
});
