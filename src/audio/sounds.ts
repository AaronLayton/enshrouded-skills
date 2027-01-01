// The game's own recorded sounds, decoded once and played back as samples at
// the game's volumes, with the small pitch variation it gives each one.
type Sound = { files: string[]; volume: number; pitch: number };
const SOUNDS = {
  attribute: { files: [0, 1, 2, 3].map((i) => `attributeIncrease_${i}`), volume: 0.3, pitch: 0.016 },
  activeSkill: { files: ["skillUnlock_0"], volume: 0.4, pitch: 0 },
  passiveSkill: { files: ["passivePerkUnlock_0"], volume: 0.35, pitch: 0 },
  refund: { files: ["skillUnlearn_0"], volume: 0.2, pitch: 0 },
  hover: { files: ["nodeFocus_0"], volume: 0.1, pitch: 0.044 },
  zoomIn: { files: ["zoomIn_0"], volume: 0.36, pitch: 0.105 },
  zoomOut: { files: ["zoomOut_0"], volume: 0.29, pitch: 0.14 },
  open: { files: ["menu_skillTreeOpen_0"], volume: 0.16, pitch: 0 },
  back: { files: ["menu_back_0"], volume: 0.15, pitch: 0 },
  click: { files: ["menu_clickNeutral_0"], volume: 0.05, pitch: 0 },
  select: { files: ["menu_entryTrigger_0"], volume: 0.24, pitch: 0 },
  failed: { files: ["menu_entryTriggerFailed_0"], volume: 0.25, pitch: 0 },
} satisfies Record<string, Sound>;
export type SoundName = keyof typeof SOUNDS;

// The game mixes these under music and ambience; on their own they can sit higher.
const MASTER = 1.8;

let context: AudioContext | null = null;
let master: GainNode | null = null;
let enabled = true;
const buffers = new Map<string, Promise<AudioBuffer | null>>();
const lastPlayed = new Map<SoundName, number>();
const lastFile = new Map<SoundName, number>();

const load = (file: string) => {
  let buffer = buffers.get(file);
  if (!buffer) {
    buffer = fetch(`/sounds/${file}.mp3`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(file))))
      .then((data) => context!.decodeAudioData(data))
      .catch(() => {
        buffers.delete(file);
        return null;
      });
    buffers.set(file, buffer);
  }
  return buffer;
};

/** Call from a user gesture: browsers keep audio off until then. */
export const wakeAudio = () => {
  if (!context) {
    if (typeof AudioContext === "undefined") return;
    context = new AudioContext({ latencyHint: "interactive" });
    master = context.createGain();
    master.gain.value = MASTER;
    master.connect(context.destination);
    for (const { files } of Object.values(SOUNDS)) files.forEach((file) => void load(file));
  }
  if (context.state === "suspended") void context.resume().catch(() => {});
};

export const setSoundEnabled = (on: boolean) => {
  enabled = on;
};

export const play = async (name: SoundName) => {
  if (!enabled || !context || context.state !== "running") return;
  const now = context.currentTime;
  if (now - (lastPlayed.get(name) ?? -1) < 0.04) return;
  lastPlayed.set(name, now);
  const { files, volume, pitch } = SOUNDS[name] as Sound;
  let index = Math.floor(Math.random() * files.length);
  if (files.length > 1 && index === lastFile.get(name)) index = (index + 1) % files.length;
  lastFile.set(name, index);
  const buffer = await load(files[index]);
  // A sound that took too long to load would land on the wrong action.
  if (!buffer || !context || context.currentTime - now > 0.25) return;
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = 1 + (Math.random() * 2 - 1) * pitch;
  const gain = context.createGain();
  gain.gain.value = volume;
  source.connect(gain).connect(master!);
  source.start();
};
