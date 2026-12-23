export type FitScalar = number | string;
export type FitMessage = Partial<Record<number, FitScalar>>;

export interface FitDeveloperValue {
  devDataIndex: number;
  fieldNum: number;
  name: string;
  units?: string;
  value: FitScalar;
}

export interface FitDecodedMessage {
  globalMsgNum: number;
  localMsgNum: number;
  fields: FitMessage;
  developerFields: FitDeveloperValue[];
}

export interface FitFieldDescription {
  devDataIndex: number;
  fieldDefNum: number;
  baseTypeId: number;
  name: string;
  scale?: number;
  offset?: number;
  units?: string;
}

export interface FitDecodeResult {
  messages: FitDecodedMessage[];
  fieldDescriptions: FitFieldDescription[];
}

interface FieldDef {
  num: number;
  size: number;
  base: number;
}

interface DevFieldDef {
  num: number;
  size: number;
  devDataIndex: number;
}

interface MsgDef {
  gnum: number;
  le: boolean;
  fields: FieldDef[];
  devFields: DevFieldDef[];
}

// Tipe dasar FIT (5 bit rendah).
const BASE_SPEC: Partial<Record<number, { size: number; signed: boolean; zeroInvalid?: boolean; float?: boolean; str?: boolean }>> = {
  0: { size: 1, signed: false }, // enum
  1: { size: 1, signed: true },  // sint8
  2: { size: 1, signed: false }, // uint8
  3: { size: 2, signed: true },  // sint16
  4: { size: 2, signed: false }, // uint16
  5: { size: 4, signed: true },  // sint32
  6: { size: 4, signed: false }, // uint32
  7: { size: 1, signed: false, str: true }, // string (UTF-8 null-terminated)
  8: { size: 4, signed: true, float: true }, // float32
  9: { size: 8, signed: true, float: true }, // float64
  10: { size: 1, signed: false, zeroInvalid: true }, // uint8z
  11: { size: 2, signed: false, zeroInvalid: true }, // uint16z
  12: { size: 4, signed: false, zeroInvalid: true }, // uint32z
  13: { size: 1, signed: false }, // byte
};

function readNumericScalar(dv: DataView, pos: number, size: number, base: number, le: boolean): number | null {
  const baseId = base & 0x1f;
  const spec = BASE_SPEC[baseId];
  if (!spec || spec.str) return null;

  if (spec.float) {
    if (size === 4) {
      const f = dv.getFloat32(pos, le);
      return Number.isFinite(f) ? f : null;
    }
    if (size === 8) {
      const f = dv.getFloat64(pos, le);
      return Number.isFinite(f) ? f : null;
    }
    return null;
  }

  // Toleransi jika ukuran field pada data tidak sama persis dengan ukuran default base type
  if (size !== 1 && size !== 2 && size !== 4) {
    if (size === 8) {
      const lo = dv.getUint32(le ? pos : pos + 4, le);
      const hi = dv.getUint32(le ? pos + 4 : pos, le);
      if (hi === 0xffffffff && lo === 0xffffffff) return null;
      return hi * 4_294_967_296 + lo;
    }
    return null;
  }

  const bits = size * 8;
  const raw = size === 1 ? dv.getUint8(pos) : size === 2 ? dv.getUint16(pos, le) : dv.getUint32(pos, le);
  const v = spec.signed && raw >= 2 ** (bits - 1) ? raw - 2 ** bits : raw;
  const sentinel = spec.signed ? 2 ** (bits - 1) - 1 : 2 ** bits - 1;
  if (raw === sentinel || (spec.zeroInvalid && raw === 0)) return null;
  return v;
}

function readFieldValue(dv: DataView, pos: number, size: number, base: number, le: boolean): FitScalar | null {
  if (pos + size > dv.byteLength) return null;
  const baseId = base & 0x1f;
  const spec = BASE_SPEC[baseId];
  if (!spec) return null;

  if (spec.str) {
    const bytes = new Uint8Array(dv.buffer, dv.byteOffset + pos, size);
    const nul = bytes.indexOf(0);
    const slice = nul >= 0 ? bytes.subarray(0, nul) : bytes;
    const text = new TextDecoder().decode(slice).trim();
    return text.length > 0 ? text : null;
  }

  const unitSize = spec.size;
  if (size > unitSize && size % unitSize === 0 && unitSize <= 8) {
    // Array pada FIT: ambil elemen valid pertama agar tetap kompatibel dengan skalar
    return readNumericScalar(dv, pos, unitSize, base, le);
  }

  return readNumericScalar(dv, pos, size, base, le);
}

/** Decoder biner FIT mandiri: mendukung big-endian, compressed timestamp, local types, dan field developer. */
export function decodeFit(buf: ArrayBuffer): FitDecodeResult {
  if (buf.byteLength < 14) throw new Error('Berkas FIT terlalu kecil.');
  const dv = new DataView(buf);
  if (String.fromCharCode(...new Uint8Array(buf, 8, 4)) !== '.FIT') {
    throw new Error('Bukan berkas FIT.');
  }

  const hdrSize = dv.getUint8(0);
  const dataSize = dv.getUint32(4, true);
  const end = Math.min(buf.byteLength - 2, hdrSize + dataSize);
  const defs = new Map<number, MsgDef>();
  const messages: FitDecodedMessage[] = [];
  const fieldDescriptions: FitFieldDescription[] = [];
  const devDescMap = new Map<string, FitFieldDescription>();

  let lastTs: number | undefined;
  let pos = hdrSize;

  while (pos < end) {
    const rh = dv.getUint8(pos++);
    let local: number;
    let compressedTs: number | undefined;

    if (rh & 0x80) {
      local = (rh >> 5) & 0x03;
      const off = rh & 0x1f;
      if (lastTs !== undefined) {
        const low = lastTs % 32;
        compressedTs = lastTs - low + off + (off < low ? 32 : 0);
        lastTs = compressedTs;
      }
    } else if (rh & 0x40) {
      local = rh & 0x0f;
      if (pos + 5 > end) throw new Error('Header definisi FIT terpotong.');
      pos += 1; // reserved
      const le = dv.getUint8(pos++) === 0;
      const gnum = dv.getUint16(pos, le);
      pos += 2;
      const n = dv.getUint8(pos++);
      if (pos + n * 3 > end) throw new Error('Daftar field FIT terpotong.');
      const fields: FieldDef[] = [];
      for (let i = 0; i < n; i++, pos += 3) {
        fields.push({ num: dv.getUint8(pos), size: dv.getUint8(pos + 1), base: dv.getUint8(pos + 2) });
      }
      const devFields: DevFieldDef[] = [];
      if (rh & 0x20) {
        if (pos + 1 > end) throw new Error('Header field developer FIT terpotong.');
        const dn = dv.getUint8(pos++);
        if (pos + dn * 3 > end) throw new Error('Daftar field developer FIT terpotong.');
        for (let i = 0; i < dn; i++, pos += 3) {
          devFields.push({
            num: dv.getUint8(pos),
            size: dv.getUint8(pos + 1),
            devDataIndex: dv.getUint8(pos + 2),
          });
        }
      }
      defs.set(local, { gnum, le, fields, devFields });
      continue;
    } else {
      local = rh & 0x0f;
    }

    const def = defs.get(local);
    if (!def) throw new Error('Definisi pesan FIT tidak ditemukan.');

    const fields: FitMessage = {};
    for (const f of def.fields) {
      // Sesuai protokol FIT compressed timestamp, field 253 dikodekan di byte header (0x80), bukan payload.
      if (compressedTs !== undefined && f.num === 253) continue;
      if (pos + f.size > end) throw new Error('Data pesan FIT terpotong.');
      const x = readFieldValue(dv, pos, f.size, f.base, def.le);
      if (x !== null) fields[f.num] = x;
      pos += f.size;
    }

    const developerFields: FitDeveloperValue[] = [];
    for (const df of def.devFields) {
      if (pos + df.size > end) throw new Error('Data field developer FIT terpotong.');
      const desc = devDescMap.get(`${df.devDataIndex}:${df.num}`);
      const baseId = desc?.baseTypeId ?? 2;
      const rawVal = readFieldValue(dv, pos, df.size, baseId, def.le);
      pos += df.size;
      if (rawVal !== null) {
        let value: FitScalar = rawVal;
        if (typeof rawVal === 'number' && desc?.scale && desc.scale > 0) {
          value = rawVal / desc.scale - (desc.offset ?? 0);
        }
        developerFields.push({
          devDataIndex: df.devDataIndex,
          fieldNum: df.num,
          name: desc?.name ?? `dev_${df.devDataIndex}_${df.num}`,
          ...(desc?.units ? { units: desc.units } : {}),
          value,
        });
      }
    }

    if (compressedTs !== undefined) fields[253] = compressedTs;
    if (typeof fields[253] === 'number') lastTs = fields[253];

    // Global message 206 = field_description untuk metadata field developer
    if (def.gnum === 206) {
      const devDataIndex = typeof fields[0] === 'number' ? fields[0] : 0;
      const fieldDefNum = typeof fields[1] === 'number' ? fields[1] : null;
      const baseTypeId = typeof fields[2] === 'number' ? fields[2] : 2;
      const name = typeof fields[3] === 'string' ? fields[3] : `dev_${devDataIndex}_${fieldDefNum ?? 0}`;
      const scale = typeof fields[6] === 'number' ? fields[6] : undefined;
      const offset = typeof fields[7] === 'number' ? fields[7] : undefined;
      const units = typeof fields[8] === 'string' ? fields[8] : undefined;
      if (fieldDefNum != null) {
        const desc: FitFieldDescription = {
          devDataIndex,
          fieldDefNum,
          baseTypeId,
          name,
          ...(scale != null ? { scale } : {}),
          ...(offset != null ? { offset } : {}),
          ...(units ? { units } : {}),
        };
        fieldDescriptions.push(desc);
        devDescMap.set(`${devDataIndex}:${fieldDefNum}`, desc);
      }
    }

    messages.push({
      globalMsgNum: def.gnum,
      localMsgNum: local,
      fields,
      developerFields,
    });
  }

  return { messages, fieldDescriptions };
}
