import type { AiSettings } from '../config';
import { externalApiHeaders, type FetchLike } from '../auth/external';
import { aiCompleter } from './index';

/**
 * Voice in any language the office speaks (Batch 19, Sri, 6 December: "voice note... perfectly there
 * in multilanguage; perfection needed").
 *
 * The browser records and turns every recording into one plain format before it is sent: WAV, one
 * channel, 16,000 samples a second. Every phone and browser records differently; this one format is what
 * both companies that can listen take, so a note from an iPhone and one from a laptop are heard alike.
 *
 * Who listens is the office's own AI connection: Gemini hears and writes in one step; OpenAI writes with
 * its speech model, then its chat model says the language and puts it into English. Claude cannot listen
 * to sound, so with Claude connected, voice is off and the screen says so.
 *
 * The words are written as they were spoken: Telugu in Telugu letters, Hindi in Devanagari, English
 * words in English letters, even inside one sentence ("Tenglish"), with names, numbers and amounts kept
 * exactly. Nothing is summarised or tidied. A word the AI could not make out is marked [unclear], so the
 * person sees where to listen again. The person always reads and corrects the words before they are kept.
 */
export interface Heard {
  /** The main language spoken, as a short code: te, hi, en. */
  language: string;
  /** The words as spoken, each in its own script. */
  text: string;
  /** The same in English; null when it was spoken in English. */
  english: string | null;
}

export const VOICE_LANGUAGES = {
  auto: 'Any (found by itself)',
  te: 'Telugu',
  hi: 'Hindi',
  en: 'English',
  ta: 'Tamil',
  kn: 'Kannada',
  ml: 'Malayalam',
  mr: 'Marathi',
  ur: 'Urdu',
  or: 'Odia',
  bn: 'Bengali',
  gu: 'Gujarati',
} as const;
export type VoiceLanguage = keyof typeof VOICE_LANGUAGES;

/** The model OpenAI writes speech down with. */
export const OPENAI_SPEECH_MODEL = 'gpt-4o-transcribe';

/** Why voice cannot be heard: said to the person as it is. */
export class VoiceRefused extends Error {
  constructor(
    readonly code: 'VOICE_NOT_WITH_CLAUDE' | 'NOTHING_HEARD' | 'VOICE_AWAY' | 'NOT_A_RECORDING',
    message: string,
  ) {
    super(message);
  }
}

/** A WAV recording as the browser makes it: one channel, 16-bit, its length in seconds. */
export function readWav(bytes: Buffer): { seconds: number; rate: number } {
  const refused = () =>
    new VoiceRefused('NOT_A_RECORDING', 'This is not a recording the app made. Record it again.');
  if (bytes.length < 44) throw refused();
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE')
    throw refused();
  // The chunks after the header: "fmt " says the format, "data" holds the sound.
  let at = 12;
  let rate = 0;
  let blockAlign = 0;
  let format = 0;
  let dataBytes = -1;
  while (at + 8 <= bytes.length) {
    const id = bytes.toString('ascii', at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    if (id === 'fmt ' && at + 24 <= bytes.length) {
      format = bytes.readUInt16LE(at + 8);
      rate = bytes.readUInt32LE(at + 12);
      blockAlign = bytes.readUInt16LE(at + 20);
    } else if (id === 'data') {
      dataBytes = Math.min(size, bytes.length - at - 8);
      break;
    }
    at += 8 + size + (size % 2);
  }
  if (format !== 1 || rate < 8000 || rate > 48000 || blockAlign < 1 || dataBytes < 0)
    throw refused();
  return { seconds: dataBytes / (rate * blockAlign), rate };
}

const WRITE_DOWN = (hint: VoiceLanguage) =>
  [
    'Write down this recording from an Indian office exactly as it was spoken.',
    hint === 'auto'
      ? 'The speaker may use Telugu, Hindi, English or another Indian language, and may mix them in one sentence.'
      : `The speaker mainly speaks ${VOICE_LANGUAGES[hint]}, and may mix in English words.`,
    'Write each word in the script of the language it was spoken in: Telugu in Telugu letters, Hindi in',
    'Devanagari, English words in English letters. Do not translate inside the text.',
    'Keep names of people and places, numbers, dates and money exactly as said; write numbers as digits',
    'and money as ₹ with Indian grouping (₹2,40,000). Do not summarise, tidy or add anything.',
    'Where a word cannot be made out, write [unclear]. Put sentence breaks and punctuation where the',
    'speaker paused.',
  ].join(' ');

const SAY_JSON =
  'Reply with JSON only: {"language": "<main language as a two-letter code, like te, hi or en>", "text": "<the words as spoken>", "english": "<a faithful English translation, or null if it was all English>"}';

function readHeard(answer: string): Heard {
  const json = /\{[\s\S]*\}/.exec(answer)?.[0];
  let read: { language?: unknown; text?: unknown; english?: unknown } = {};
  try {
    read = json === undefined ? {} : (JSON.parse(json) as typeof read);
  } catch {
    read = {};
  }
  const text = typeof read.text === 'string' ? read.text.trim() : '';
  if (text === '' || /^\[?unclear\]?$/i.test(text)) {
    throw new VoiceRefused(
      'NOTHING_HEARD',
      'Nothing could be made out. Speak a little closer to the phone and record again.',
    );
  }
  const language =
    typeof read.language === 'string' && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(read.language.trim())
      ? read.language.trim().slice(0, 2)
      : 'und';
  const english =
    typeof read.english === 'string' && read.english.trim() !== '' && language !== 'en'
      ? read.english.trim()
      : null;
  return { language, text, english };
}

/** Hears one recording with the office's AI. The key goes only in the request. */
export async function hear(
  settings: AiSettings,
  fetchFn: FetchLike,
  wav: Buffer,
  hint: VoiceLanguage,
): Promise<Heard> {
  const apiKey = settings.apiKey?.reveal() ?? '';
  if (settings.provider === 'claude' || settings.provider === 'standin') {
    throw new VoiceRefused(
      'VOICE_NOT_WITH_CLAUDE',
      'Voice needs the office’s AI to be Gemini or OpenAI: Claude cannot listen to sound. Type instead, or ask the admin to connect Gemini or OpenAI.',
    );
  }
  if (settings.provider === 'gemini') {
    const base = (settings.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(
      /\/+$/,
      '',
    );
    const url = `${base}/models/${encodeURIComponent(settings.model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { inline_data: { mime_type: 'audio/wav', data: wav.toString('base64') } },
                { text: `${WRITE_DOWN(hint)}\n\n${SAY_JSON}` },
              ],
            },
          ],
          generationConfig: { temperature: 0, responseMimeType: 'application/json' },
        }),
      });
    } catch {
      throw new VoiceRefused('VOICE_AWAY', 'The AI could not be reached. Try again in a minute.');
    }
    if (!res.ok)
      throw new VoiceRefused('VOICE_AWAY', `The AI answered ${res.status}. Try again in a minute.`);
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    return readHeard(
      (data.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? '').join(''),
    );
  }
  // OpenAI: its speech model writes the words down; its chat model names the language and translates.
  const base = (settings.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'note.wav');
  form.append('model', OPENAI_SPEECH_MODEL);
  form.append('response_format', 'json');
  if (hint !== 'auto') form.append('language', hint);
  form.append('prompt', WRITE_DOWN(hint));
  let res: Response;
  try {
    res = await fetchFn(`${base}/audio/transcriptions`, {
      method: 'POST',
      headers: externalApiHeaders(apiKey),
      body: form,
    });
  } catch {
    throw new VoiceRefused('VOICE_AWAY', 'The AI could not be reached. Try again in a minute.');
  }
  if (!res.ok)
    throw new VoiceRefused('VOICE_AWAY', `The AI answered ${res.status}. Try again in a minute.`);
  const written = ((await res.json()) as { text?: string }).text?.trim() ?? '';
  if (written === '') {
    throw new VoiceRefused(
      'NOTHING_HEARD',
      'Nothing could be made out. Speak a little closer to the phone and record again.',
    );
  }
  let named: string;
  try {
    named = await aiCompleter(settings, fetchFn)(
      `You are given words written down from an Indian office recording. Do not change them. ${SAY_JSON} Put the given words, unchanged, in "text".`,
      written,
    );
  } catch {
    // The words were heard; only the language and English are missing. They are still worth keeping.
    return { language: hint === 'auto' ? 'und' : hint, text: written, english: null };
  }
  // The words are the speech model's, whatever the chat model wrote back.
  try {
    return { ...readHeard(named), text: written };
  } catch {
    return { language: hint === 'auto' ? 'und' : hint, text: written, english: null };
  }
}
