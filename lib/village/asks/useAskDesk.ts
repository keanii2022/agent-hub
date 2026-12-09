"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { sendDeskDecision, watchDeskDecisions, type DeskAnswer, type DeskDecisions } from "../../decisions";
import type { FeedChoice } from "../../feed/format";
import type { Ask } from "./asks";
import { wordsAfterAnswer, type AfterAnswer } from "./words";

export type AskDesk = {
  /** The asks with an answer on record, by desk key: each gets one (H6), so they have nothing left to ask. */
  answered: ReadonlySet<string>;
  /** null until the hub has said which doors are open. */
  canAnswer(ask: Ask): boolean | null;
  answer(ask: Ask, choice: FeedChoice, note?: string): Promise<AfterAnswer>;
};

function keyOf(project: string, lineId: string): string {
  return `${project}/${lineId}`;
}

/** The village's own way to answer: the same decision writer and doors the desk uses. */
export function useAskDesk(): AskDesk {
  const [decisions, setDecisions] = useState<DeskDecisions | null>(null);
  const [answeredHere, setAnsweredHere] = useState<ReadonlySet<string>>(new Set());

  useEffect(
    () =>
      watchDeskDecisions((heard) => {
        // A silent hub never wipes what was already known.
        if (heard !== "unreachable") setDecisions(heard);
      }),
    [],
  );

  const answered = useMemo(
    () =>
      new Set([
        ...(decisions?.answers ?? []).map((made: DeskAnswer) => keyOf(made.project, made.lineId)),
        ...answeredHere,
      ]),
    [decisions, answeredHere],
  );

  const canAnswer = useCallback(
    (ask: Ask): boolean | null =>
      decisions === null ? null : (ask.line.demo ? decisions.canAnswer : decisions.canAnswerReal).includes(ask.project),
    [decisions],
  );

  const answer = useCallback(async (ask: Ask, choice: FeedChoice, note?: string): Promise<AfterAnswer> => {
    const outcome = await sendDeskDecision({
      project: ask.project,
      lineId: ask.lineId,
      choice: choice.id,
      ...(note !== undefined && { note }),
    });
    if (outcome !== "unreachable" && "answer" in outcome) {
      setAnsweredHere((keys) => new Set(keys).add(ask.key));
    }
    return wordsAfterAnswer(outcome, ask.project);
  }, []);

  return { answered, canAnswer, answer };
}
