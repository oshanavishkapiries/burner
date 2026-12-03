import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../fixtures/generated/", import.meta.url));
mkdirSync(cwd, { recursive: true });
const ffmpeg = (...args) =>
  execFileSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-y",
      "-filter_threads",
      "1",
      ...args,
    ],
    { cwd, stdio: "inherit" },
  );
const video = "testsrc2=size=160x90:rate=25";
ffmpeg(
  "-f",
  "lavfi",
  "-i",
  video,
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:sample_rate=48000",
  "-t",
  "10",
  "-c:v",
  "libx264",
  "-threads:v",
  "1",
  "-pix_fmt",
  "yuv420p",
  "-c:a",
  "aac",
  "-ac",
  "2",
  "-movflags",
  "+faststart",
  "stereo.mp4",
);
ffmpeg(
  "-display_rotation:v:0",
  "90",
  "-i",
  "stereo.mp4",
  "-c",
  "copy",
  "rotated.mp4",
);
ffmpeg(
  "-f",
  "lavfi",
  "-i",
  "color=c=teal:size=64x64",
  "-frames:v",
  "1",
  "-threads:v",
  "1",
  "-update",
  "1",
  "cover.jpg",
);
writeFileSync(
  cwd + "chapters.ffmeta",
  ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=10000\ntitle=Opening\n",
);
writeFileSync(
  cwd + "sinhala.srt",
  "1\n00:00:01,000 --> 00:00:03,000\nසිංහල උපසිරැසි\n",
);

// A tiny PGS display set containing a 4×2 palette-indexed rectangle.
// The end segment commits each composition, including the later empty one.
const segments = [];
function pgs(time, type, hex = "") {
  const payload = Buffer.from(hex, "hex");
  const header = Buffer.alloc(13);
  header.write("PG");
  header.writeUInt32BE(time * 90_000, 2);
  header.writeUInt32BE(time * 90_000, 6);
  header[10] = type;
  header.writeUInt16BE(payload.length, 11);
  segments.push(header, payload);
}
pgs(
  1,
  0x16,
  "00a0 005a 10 0000 80 00 00 01 0000 00 00 0014 0014".replaceAll(" ", ""),
);
pgs(1, 0x17, "01000014001400040002");
pgs(1, 0x14, "0000001080800001eb8080ff");
pgs(1, 0x15, "000000c000001000040002010101010000010101010000");
pgs(1, 0x80);
pgs(3, 0x16, "00a0005a10000100000000");
pgs(3, 0x80);
writeFileSync(cwd + "bitmap-source.sup", Buffer.concat(segments));

ffmpeg(
  "-i",
  "stereo.mp4",
  "-f",
  "lavfi",
  "-i",
  "anullsrc=r=48000:cl=5.1",
  "-i",
  "sinhala.srt",
  "-fix_sub_duration",
  "-itsoffset",
  "1",
  "-i",
  "bitmap-source.sup",
  "-f",
  "ffmetadata",
  "-i",
  "chapters.ffmeta",
  "-t",
  "10",
  "-map_chapters",
  "4",
  "-map",
  "0:v",
  "-map",
  "1:a",
  "-map",
  "0:a",
  "-map",
  "2:s",
  "-map",
  "3:s",
  "-c:v",
  "copy",
  "-c:a:0",
  "eac3",
  "-c:a:1",
  "copy",
  "-c:s:0",
  "srt",
  "-c:s:1",
  "dvdsub",
  "-metadata:s:a:0",
  "language=eng",
  "-metadata:s:a:0",
  "title=Surround",
  "-metadata:s:a:1",
  "language=hin",
  "-metadata:s:a:1",
  "title=Stereo",
  "-metadata:s:s:0",
  "language=sin",
  "-metadata:s:s:0",
  "title=Sinhala",
  "-metadata:s:s:1",
  "language=eng",
  "-metadata:s:s:1",
  "title=Signs",
  "-disposition:a:0",
  "default",
  "-disposition:a:1",
  "0",
  "-disposition:s:0",
  "default",
  "-disposition:s:1",
  "forced",
  "-attach",
  "cover.jpg",
  "-metadata:s:t:0",
  "mimetype=image/jpeg",
  "dual-audio.mkv",
);

ffmpeg(
  "-f",
  "lavfi",
  "-i",
  "color=size=3840x2160:rate=25",
  "-frames:v",
  "3",
  "-pix_fmt",
  "yuv420p10le",
  "-c:v",
  "libx265",
  "-preset",
  "ultrafast",
  "-x265-params",
  "pools=1:frame-threads=1:log-level=error",
  "-color_primaries",
  "bt2020",
  "-colorspace",
  "bt2020nc",
  "-color_trc",
  "smpte2084",
  "hdr.mkv",
);
ffmpeg(
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=160x96:rate=50",
  "-t",
  "13",
  "-vf",
  "tinterlace=interleave_top",
  "-c:v",
  "mpeg2video",
  "-threads:v",
  "1",
  "-flags",
  "+ilme+ildct",
  "-top",
  "1",
  "interlaced-known.mkv",
);

// Start the video after the initial probe window. Void Matroska's FieldOrder
// element without shifting any offsets so ffprobe has to report it as unknown.
ffmpeg(
  "-itsoffset",
  "7",
  "-i",
  "interlaced-known.mkv",
  "-f",
  "lavfi",
  "-i",
  "anullsrc",
  "-t",
  "20",
  "-map",
  "0:v",
  "-map",
  "1:a",
  "-c:v",
  "copy",
  "-c:a",
  "aac",
  "interlaced.mkv",
);
const interlaced = readFileSync(cwd + "interlaced.mkv");
const order = interlaced.indexOf(Buffer.from("9a81019d81", "hex"));
if (order < 0 || order > 1024) throw new Error("Missing Matroska field order");
interlaced[order + 3] = 0xec;
writeFileSync(cwd + "interlaced.mkv", interlaced);

ffmpeg(
  "-i",
  "stereo.mp4",
  "-map",
  "0:v",
  "-an",
  "-vf",
  "select='not(mod(n,3)) + not(mod(n,5))'",
  "-fps_mode",
  "vfr",
  "-t",
  "2",
  "-c:v",
  "libx264",
  "-threads:v",
  "1",
  "variable.mp4",
);
ffmpeg(
  "-i",
  "hdr.mkv",
  "-c",
  "copy",
  "-bsf:v",
  "hevc_metadata=transfer_characteristics=18",
  "hlg.mkv",
);
ffmpeg("-i", "stereo.mp4", "-map", "0:a", "-c:a", "copy", "audio-only.mp4");
ffmpeg(
  "-i",
  "stereo.mp4",
  "-map",
  "0:v",
  "-c:v",
  "copy",
  "-bsf:v",
  "h264_mp4toannexb",
  "no-duration.h264",
);
ffmpeg(
  "-i",
  "stereo.mp4",
  "-i",
  "cover.jpg",
  "-map",
  "0:a",
  "-map",
  "1:v",
  "-c",
  "copy",
  "-disposition:v",
  "attached_pic",
  "cover-only.mp4",
);
ffmpeg(
  "-i",
  "dual-audio.mkv",
  "-itsoffset",
  "1",
  "-i",
  "bitmap-source.sup",
  "-map",
  "0:v:0",
  "-map",
  "0:s:0",
  "-map",
  "1:s",
  "-c",
  "copy",
  "-metadata:s:s:1",
  "language=eng",
  "pgs.mkv",
);
ffmpeg(
  "-i",
  "pgs.mkv",
  "-map",
  "0:s:1",
  "-c",
  "copy",
  "-f",
  "sup",
  "bitmap.sup",
);
const mp4 = readFileSync(cwd + "stereo.mp4");
writeFileSync(
  cwd + "truncated.mp4",
  mp4.subarray(0, Math.floor(mp4.length * 0.8)),
);
writeFileSync(cwd + "non-media.mkv", "This is a text file.\n");

// A DVD program stream provides the VobSub .sub sectors. The index supplies
// the decoder palette and the byte position of the first subtitle packet.
ffmpeg(
  "-i",
  "dual-audio.mkv",
  "-map",
  "0:s:1",
  "-c",
  "copy",
  "-f",
  "dvd",
  "bitmap.sub",
);
const dvd = readFileSync(cwd + "bitmap.sub");
const packet = dvd.indexOf(Buffer.from("000001bd", "hex"));
if (packet < 0) throw new Error("Missing DVD subtitle packet");
const sector = Math.floor(packet / 2048) * 2048;
writeFileSync(
  cwd + "bitmap.idx",
  `# VobSub index file, v7 (do not modify this line!)
size: 160x90
palette: 000000, ffffff, ffffff, ffffff, ffffff, ffffff, ffffff, ffffff, ffffff, ffffff, ffffff, ffffff, ffffff, ffffff, ffffff, ffffff
id: en, index: 0
timestamp: 00:00:01:000, filepos: ${sector.toString(16).padStart(9, "0")}
`,
);

const sinhala = readFileSync(cwd + "sinhala.srt", "utf8");
const plain = "1\n00:00:01,000 --> 00:00:03,000\nCafé déjà vu\n";
const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 160
PlayResY: 90
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Noto Sans Sinhala,12,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,1,1,2,0,0,0,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\pos(50,20)}Hello
`;
const ttml =
  '<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="1s" end="3s">Hello</p></div></body></tt>';
for (const [name, content] of Object.entries({
  "sinhala-bom.srt": "\ufeff" + sinhala,
  "sinhala-utf16.srt": Buffer.from("\ufeff" + sinhala, "utf16le"),
  "windows.srt": Buffer.from(plain, "latin1"),
  "caption.vtt":
    "WEBVTT\n\n00:00:01.000 --> 00:00:03.000 align:center\nHello\n",
  "sign.ass": ass,
  "caption.ssa": ass
    .replace("v4.00+", "v4.00")
    .replace("[V4+ Styles]", "[V4 Styles]")
    .replace("Layer, Start", "Marked, Start")
    .replace("Dialogue: 0,", "Dialogue: Marked=0,"),
  "microdvd.sub": "{24}{72}Hello\n",
  "subviewer.sub":
    "[INFORMATION]\n[SUBTITLE]\n00:00:01.00,00:00:03.00\nHello\n",
  "caption.sbv": "0:00:01.000,0:00:03.000\nHello\n",
  "caption.smi":
    "<SAMI><BODY><SYNC Start=1000><P>Hello<SYNC Start=3000><P>&nbsp;</BODY></SAMI>",
  "caption.ttml": ttml,
  "caption.dfxp": ttml,
  "broken.srt": plain + "\n2\nbroken\n\n3\ninvalid\n\n4\nmissing\n",
  "empty.srt": "",
}))
  writeFileSync(cwd + name, content);
