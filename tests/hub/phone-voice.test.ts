import { describe, expect, it } from "vitest";
import {
  CALL_START,
  CREW_START_GRACE_MS,
  HEAR_RATE,
  SPEECH_LEVEL,
  turnGapOf,
  sentencesOf,
  speechChunksOf,
  callGateFor,
  callRefusalOf,
  downsampleTo16k,
  int16LittleEndianOf,
  levelOf,
  nextCallState,
  speechGate,
  turnsToSpeak,
  voiceStatusOf,
} from "../../phone/voice.js";

const CHUNK_MS = 50;
const feedFor = (gate: ReturnType<typeof speechGate>, level: number, ms: number) => {
  let state = "";
  for (let spent = 0; spent < ms; spent += CHUNK_MS) state = gate.feed(level, CHUNK_MS);
  return state;
};

describe("turning the mic's sound into what the Mac hears", () => {
  it("averages 48 kHz down to 16 kHz, three samples into one", () => {
    const out = downsampleTo16k(Float32Array.from([0.3, 0.3, 0.3, -0.6, 0, 0]), 48000);
    expect(out.length).toBe(2);
    expect(out[0]).toBeCloseTo(0.3);
    expect(out[1]).toBeCloseTo(-0.2);
  });

  it("handles 44.1 kHz and leaves 16 kHz alone", () => {
    expect(downsampleTo16k(new Float32Array(44100), 44100).length).toBe(HEAR_RATE);
    expect(Array.from(downsampleTo16k(Float32Array.from([0.5, -0.5]), HEAR_RATE))).toEqual([0.5, -0.5]);
  });

  it("writes 16-bit little-endian samples, clipped to the edges", () => {
    const bytes = int16LittleEndianOf(Float32Array.from([0, 1, -1, 2, 0.5]));
    const view = new DataView(bytes.buffer);
    expect(bytes.length).toBe(10);
    expect([0, 2, 4, 6, 8].map((at) => view.getInt16(at, true))).toEqual([0, 32767, -32768, 32767, 16384]);
    expect([bytes[2], bytes[3]]).toEqual([0xff, 0x7f]);
  });

  it("measures loudness as root mean square", () => {
    expect(levelOf(new Float32Array(0))).toBe(0);
    expect(levelOf(Float32Array.from([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5);
  });
});

describe("hearing when speech starts and ends", () => {
  it("waits, hears speech, and ends after a quiet spell", () => {
    const gate = speechGate();
    expect(feedFor(gate, 0.001, 500)).toBe("listening");
    expect(feedFor(gate, 0.1, 400)).toBe("speaking");
    expect(gate.heardSpeech).toBe(true);
    expect(feedFor(gate, 0.001, 1000)).toBe("speaking");
    expect(feedFor(gate, 0.001, 250)).toBe("done");
  });

  it("ignores a click too short to be speech", () => {
    const gate = speechGate();
    gate.feed(0.5, 50);
    expect(gate.feed(0.001, 50)).toBe("listening");
    expect(gate.heardSpeech).toBe(false);
  });

  it("gives up when nobody speaks in time, and stops at the most it may hear", () => {
    expect(feedFor(speechGate(), 0.001, 8000)).toBe("nothing");
    const talker = speechGate();
    expect(feedFor(talker, 0.1, 30000)).toBe("full");
  });

  it("on a call: silence never ends it, and a mid-sentence pause doesn't end a turn", () => {
    const gate = speechGate(callGateFor("listening"));
    expect(feedFor(gate, 0.001, 20000)).toBe("listening");
    feedFor(gate, 0.1, 500);
    expect(feedFor(gate, 0.001, 1500)).toBe("speaking");
    feedFor(gate, 0.1, 500);
    expect(feedFor(gate, 0.001, 2000)).toBe("done");
  });

  it("while the crew talks, only louder and longer speech cuts in", () => {
    const echo = speechGate(callGateFor("crew"));
    feedFor(echo, SPEECH_LEVEL * 2, 2000);
    expect(echo.heardSpeech).toBe(false);
    const quick = speechGate(callGateFor("crew"));
    feedFor(quick, SPEECH_LEVEL * 4, 300);
    expect(quick.heardSpeech).toBe(false);
    const keani = speechGate(callGateFor("crew"));
    feedFor(keani, SPEECH_LEVEL * 4, 400);
    expect(keani.heardSpeech).toBe(true);
  });
});

describe("which crew turns to say out loud", () => {
  const you = { who: "you", text: "hey" };
  const hexx = { who: "agent", agent: "hexx", text: "yo" };
  const c = { who: "agent", agent: "c", text: "sup" };
  const landed = { who: "landed", text: "done" };

  it("says finished crew turns after the mark, never yours or the landed card", () => {
    expect(turnsToSpeak([you, hexx, c, landed], false, 0)).toEqual({ speak: [hexx, c], upTo: 4, said: 0 });
  });

  it("holds the last turn while the crew is still answering", () => {
    expect(turnsToSpeak([you, hexx, c], true, 1)).toEqual({ speak: [hexx], upTo: 2, said: 0 });
    expect(turnsToSpeak([you, hexx], true, 1)).toEqual({ speak: [], upTo: 1, said: 0 });
  });

  it("says nothing twice, and starts over when the turns shrink", () => {
    expect(turnsToSpeak([you, hexx], false, 2)).toEqual({ speak: [], upTo: 2, said: 0 });
    expect(turnsToSpeak([you], false, 5)).toEqual({ speak: [], upTo: 1, said: 0 });
  });

  it("starts saying the line still coming once a sentence of it is finished, then says only the rest", () => {
    const coming = (text: string) => ({ who: "agent", agent: "big-bro", text });
    expect(turnsToSpeak([you, coming("Yo, what's")], true, 1)).toEqual({ speak: [], upTo: 1, said: 0 });
    const first = turnsToSpeak([you, coming("Yo, what's good? You still")], true, 1);
    expect(first).toEqual({ speak: [coming("Yo, what's good?")], upTo: 1, said: 16 });
    const second = turnsToSpeak([you, coming("Yo, what's good? You still on the store? Say")], true, first.upTo, first.said);
    expect(second.speak).toEqual([coming("You still on the store?")]);
    const done = turnsToSpeak([you, coming("Yo, what's good? You still on the store? Say less.")], false, second.upTo, second.said);
    expect(done).toEqual({ speak: [coming("Say less.")], upTo: 2, said: 0 });
  });

  it("finishes a half-said turn when a later one starts", () => {
    const bro = { who: "agent", agent: "big-bro", text: "Bet. Store it is." };
    expect(turnsToSpeak([you, bro, c], true, 1, 4)).toEqual({ speak: [{ ...bro, text: "Store it is." }], upTo: 2, said: 0 });
  });
});

describe("the voice setup's shape", () => {
  it("fills gaps and refuses what isn't one", () => {
    expect(voiceStatusOf(null)).toBeNull();
    expect(voiceStatusOf({ houses: [] })).toBeNull();
    expect(voiceStatusOf({ ready: false, missing: "" })).toMatchObject({ ready: false, missing: null, choices: [], needed: 3 });
  });
});

describe("a call, step by step", () => {
  const at = 1000;
  const sent = { owner: true, sent: true, heard: "yo" };

  it("listens, sends, then the crew answers", () => {
    let state = nextCallState(CALL_START, { type: "speech-end" });
    expect(state.phase).toBe("sending");
    state = nextCallState(state, { type: "answer", heard: sent, at });
    expect(state).toMatchObject({ phase: "crew", sentAt: at, sawAnswering: false });
  });

  it("listens again once the crew stops and nobody is talking out loud", () => {
    let state = nextCallState({ ...CALL_START, phase: "sending" }, { type: "answer", heard: sent, at });
    state = nextCallState(state, { type: "read", answering: true, speaking: false, at: at + 500 });
    expect(state.phase).toBe("crew");
    state = nextCallState(state, { type: "read", answering: false, speaking: true, at: at + 900 });
    expect(state.phase).toBe("crew");
    state = nextCallState(state, { type: "read", answering: false, speaking: false, at: at + 1000 });
    expect(state.phase).toBe("listening");
  });

  it("gives the crew a moment to start before listening again", () => {
    const state = nextCallState({ ...CALL_START, phase: "sending" }, { type: "answer", heard: sent, at });
    expect(nextCallState(state, { type: "read", answering: false, speaking: false, at: at + 100 }).phase).toBe("crew");
    expect(nextCallState(state, { type: "read", answering: false, speaking: false, at: at + CREW_START_GRACE_MS }).phase).toBe("listening");
  });

  it("goes back to listening when nothing was heard or it didn't send", () => {
    const sending = { ...CALL_START, phase: "sending" };
    expect(nextCallState(sending, { type: "answer", heard: {}, at }).phase).toBe("listening");
    expect(nextCallState(sending, { type: "answer", heard: { reason: "no" }, at }).phase).toBe("listening");
    expect(nextCallState(sending, { type: "answer", heard: { owner: true, sent: false }, at }).phase).toBe("listening");
  });

  it("a stranger ends the call's loop", () => {
    expect(nextCallState({ ...CALL_START, phase: "sending" }, { type: "answer", heard: { owner: false, roast: [] }, at }).phase).toBe("stranger");
  });

  it("Keani cutting in takes the turn back; mute flips; hang-up ends it for good", () => {
    expect(nextCallState({ ...CALL_START, phase: "crew" }, { type: "barge" }).phase).toBe("listening");
    expect(nextCallState(CALL_START, { type: "barge" })).toBe(CALL_START);
    expect(nextCallState(CALL_START, { type: "mute" }).muted).toBe(true);
    const ended = nextCallState(CALL_START, { type: "hangup" });
    expect(ended.phase).toBe("ended");
    expect(nextCallState(ended, { type: "speech-end" }).phase).toBe("ended");
  });
});

describe("turnGapOf", () => {
  it("leaves a clear beat when the speaker changes and a breath between one speaker's sentences", () => {
    expect(turnGapOf(null, "maya")).toBe(0);
    expect(turnGapOf("maya", "maya")).toBe(0.15);
    expect(turnGapOf("maya", "hexx", () => 0)).toBeCloseTo(0.7);
    expect(turnGapOf("maya", "hexx", () => 1)).toBeCloseTo(0.9);
  });
});

describe("speechChunksOf", () => {
  it("asks for the opening sentence alone and the rest as one run, so there's one join instead of a gap per sentence", () => {
    expect(speechChunksOf("Okay so the store is live. Ads start Monday. Want the link?")).toEqual(["Okay so the store is live.", "Ads start Monday. Want the link?"]);
    expect(speechChunksOf("Yo, what's good?")).toEqual(["Yo, what's good?"]);
  });

  it("keeps a too-short opener with the next sentence, since the own voice babbles on a word or two", () => {
    expect(speechChunksOf("Yo. What's good with you? You still on the store?")).toEqual(["Yo. What's good with you?", "You still on the store?"]);
    expect(speechChunksOf("Nah. Facts.")).toEqual(["Nah. Facts."]);
    expect(speechChunksOf(" ... ")).toEqual([]);
  });
});

describe("sentencesOf", () => {
  it("splits a line at full stops and drops the lone pause marks", () => {
    expect(sentencesOf("This is Big Bro, the Chief of Staff. ... Found it. Nine a.m. twenty leads!")).toEqual(["This is Big Bro, the Chief of Staff.", "Found it.", "Nine a.m.", "twenty leads!"]);
    expect(sentencesOf("Wait, for real?")).toEqual(["Wait, for real?"]);
    expect(sentencesOf(" ... ")).toEqual([]);
  });
});

describe("callRefusalOf", () => {
  const CANT_REACH = "The phone couldn't reach the hub.";

  it("says the Mac's reason out loud when it heard Keani but the crew is resting", () => {
    const resting = "The crew's used its 60% of this 5-hour window, so it's resting. It picks back up at 9:30 AM.";
    expect(callRefusalOf({ heard: "what's going on", owner: true, sent: false, reason: resting }, CANT_REACH)).toBe(resting);
  });

  it("says a reason from a hub that couldn't check who spoke", () => {
    expect(callRefusalOf({ reason: "Voice isn't set up on the Mac yet." }, CANT_REACH)).toBe("Voice isn't set up on the Mac yet.");
  });

  it("falls back when Keani was heard but no reason came back", () => {
    expect(callRefusalOf({ owner: true, sent: false }, CANT_REACH)).toBe(CANT_REACH);
  });

  it("stays quiet when the crew answers, a stranger spoke, or nothing was heard", () => {
    expect(callRefusalOf({ owner: true, sent: true }, CANT_REACH)).toBeNull();
    expect(callRefusalOf({ owner: false, sent: false, reason: "not you" }, CANT_REACH)).toBeNull();
    expect(callRefusalOf({ nothing: true }, CANT_REACH)).toBeNull();
  });
});
