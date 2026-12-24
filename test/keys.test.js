import test from 'node:test';
import assert from 'node:assert/strict';
import { SUITES, schedule, digest, trafficKey, RecordCipher } from '../src/core/keys.js';
import { concat, hex, unhex, utf8, text } from '../src/core/bytes.js';

test('key schedule matches the NIST ACVP vectors for TLS 1.3', async () => {
  // github.com/usnistgov/ACVP-Server, gen-val/json-files/TLS-v1.3-KDF-RFC8446
  const suite = SUITES[0x1301];
  const transcript = [];
  const hash = (h) => { transcript.push(unhex(h)); return digest(suite.hash, concat(...transcript)); };
  const keys = await schedule(suite,
    unhex('EFFE9EC26AA29FD750DFA6A10B944D74071595B27EE88887D5E11C84590B5CC3'),
    unhex('56288B726C73829F7A3E47B103837C8139ACF552E7530C7A710B35ED41191698'));
  await hash('E9137679E582BA7C1DB41CF725F86C6D09C8C05F297BAD9A65B552EAF524FDE4');
  const hs = await keys.handshakeSecrets(await hash('23ECCFD030790748C8F8D8A656FD98D717F1B62AF3712F97211D2070B499F98A'));
  assert.equal(hex(hs.client).toUpperCase(), 'B32306C3CE9932C460A1FE6C0F060593974842036B96FA45049B7352E71C2AD2');
  assert.equal(hex(hs.server).toUpperCase(), '22787F8CA269D34BC549AC8BA19F2040938A3AA370D7CC9D60F720882B88D01B');
  const ap = await keys.applicationSecrets(await hash('C750EDA6696CD101B142BD79E00E6AC8C5F2C0ABC78DD64F4D991326659E9299'));
  assert.equal(hex(ap.client).toUpperCase(), '47D7EA08397B5871154B0FE85584BCC30A87C69E84D69B56007C5B21F76493BA');
  assert.equal(hex(ap.server).toUpperCase(), 'EFBDB0C873C0480DA57307083839A8984BE25B9A8545E4FCA029940FE2800565');
});

test('traffic keys match RFC 8448', async () => {
  const { key, iv } = await trafficKey(SUITES[0x1301], unhex('b67b7d690cc16c4e75e54213cb2d37b4e9c912bcded9105d42befd59d391ad38'));
  assert.equal(hex(key), '3fce516009c21727d0f2e4e86ee403bc');
  assert.equal(hex(iv), '5d313eb2671276ee13000b30');
});

test('a sealed record opens once, in order, and only untouched', async () => {
  for (const id of [0x1301, 0x1302]) {
    const suite = SUITES[id];
    const secret = new Uint8Array(suite.hashLength).fill(7);
    const [a, b] = [await RecordCipher.create(suite, secret), await RecordCipher.create(suite, secret)];
    const first = await a.seal(23, utf8('GET / HTTP/1.1'));
    const second = await a.seal(23, utf8('second'));
    assert.deepEqual([...first.subarray(0, 3)], [23, 3, 3]);
    assert.equal(text((await b.open(first)).content), 'GET / HTTP/1.1');
    const flipped = second.slice(); flipped[9] ^= 1;
    await assert.rejects(b.open(flipped), /does not match/);
    b.sequence = 1;
    assert.equal(text((await b.open(second)).content), 'second');
  }
});
