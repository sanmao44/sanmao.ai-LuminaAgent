import { PhotoshopMetadataReader, ReadLimit, checkEnd } from "./photoshop-metadata";

const MAX_RECORDS = 1024;
const LONG_TAGS = new Set(["LMsk", "Lr16", "Lr32", "Layr", "Mt16", "Mt32", "Mtrn", "Alph", "FMsk", "lnk2", "FEid", "FXid", "PxSD"]);

class MetadataReader extends PhotoshopMetadataReader {
  async tag(limit: number, psb: boolean) {
    const header = new TextDecoder().decode(await this.read(8, limit));
    if (!/^(8BIM|8B64)/.test(header)) return;
    const key = header.slice(4);
    return { key, end: await this.sectionEnd(limit, psb && LONG_TAGS.has(key)) };
  }
}

async function findLayerInfo(reader: MetadataReader, limit: number, psb: boolean) {
  if (reader.offset === limit) return;
  const end = await reader.sectionEnd(limit, psb);
  if (reader.offset < end) return end;
  // High bit depth documents can put the records after the global mask instead.
  if (reader.offset === limit) return;
  reader.offset = await reader.sectionEnd(limit);
  for (let i = 0; i < 128 && reader.offset + 12 <= limit; i++) {
    const tag = await reader.tag(limit, psb);
    if (!tag) break;
    if (["Lr16", "Lr32", "Layr"].includes(tag.key)) return tag.end;
    reader.offset = tag.end + (4 - (tag.end - reader.offset) % 4) % 4;
  }
}

async function readRecord(reader: MetadataReader, limit: number, psb: boolean) {
  const channels = (await reader.read(18, limit)).getUint16(16);
  reader.offset += channels * (psb ? 10 : 6);
  const blend = await reader.read(12, limit);
  if (blend.getUint32(0) !== 0x3842494d) throw new Error("PSD / PSB 图层记录无效");
  const visible = !(blend.getUint8(10) & 2);
  const extra = await reader.sectionEnd(limit);
  reader.offset = await reader.sectionEnd(extra); // mask
  reader.offset = await reader.sectionEnd(extra); // blending ranges
  const size = (await reader.read(1, extra)).getUint8(0);
  let name = new TextDecoder().decode(await reader.read(size, extra));
  reader.offset = checkEnd(reader.offset + 3 - size % 4, extra);
  let divider = 0, kind = "图层";
  for (let i = 0; i < 128 && reader.offset + 12 <= extra; i++) {
    const tag = await reader.tag(extra, psb);
    if (!tag) break;
    const { key, end } = tag;
    const length = end - reader.offset;
    if (key === "luni" && length >= 4) {
      const units = (await reader.read(4, end)).getUint32(0);
      name = new TextDecoder("utf-16be").decode(await reader.read(Math.min(units, 120) * 2, end));
    } else if ((key === "lsct" || key === "lsdk") && length >= 4) {
      divider = (await reader.read(4, end)).getUint32(0);
    } else if (key === "artb" || key === "artd") kind = "画板";
    else if (key === "TySh") kind = "文字";
    else if (["SoLd", "SoLE", "PlLd"].includes(key)) kind = "智能对象";
    reader.offset = end + length % 2;
  }
  reader.offset = extra;
  if (divider === 3) return;
  if (divider && kind !== "画板") kind = "组";
  const label = name.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, 120) || "未命名";
  return { visible, kind, label, exact: !!name && label === name && name.length < 120 };
}

export async function readPhotoshopLayerRecords(file: Blob, fileName: string) {
  const reader = new MetadataReader(file);
  const { psb, width, height, mode, depth, channels } = await reader.header(fileName);
  reader.offset = await reader.sectionEnd(file.size); // color data
  reader.offset = await reader.sectionEnd(file.size); // image resources
  const maskEnd = await reader.sectionEnd(file.size, psb);
  const records: NonNullable<Awaited<ReturnType<typeof readRecord>>>[] = [];
  let truncated = false;
  try {
    const end = await findLayerInfo(reader, maskEnd, psb);
    if (end) {
      const count = Math.abs((await reader.read(2, end)).getInt16(0));
      truncated = count > MAX_RECORDS;
      for (let i = 0; i < Math.min(count, MAX_RECORDS); i++) {
        const record = await readRecord(reader, end, psb);
        if (record) records.push(record);
      }
    }
  } catch (error) {
    if (!(error instanceof ReadLimit)) throw error;
    truncated = true;
  }
  return { records: records.reverse(), psb, width, height, mode, depth, channels, truncated, compositeAt: maskEnd };
}
