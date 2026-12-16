# Night Train

The hub as a night train instead of a village. You ride in the lounge car,
and you don't go looking for the crew: they come to you. One at a time, a crew
member walks down the aisle, sits across the table and shows you what they
brought: an ask to stamp, a lesson from school, a role check they passed, a
money move, a fault in the engine. You answer and they move on, and the next
one sits down. Every note you write goes on their ticket and back to them to
learn from. Out the window, each project passes as a little town. Its lights
are the real state of its crew: warm when they're working, a swinging lantern
when they need you, dark when there's no news. When nobody's waiting, the
train just rolls on through the night. The departure board shows every line,
the freight (money crew), the crew manifest (what each agent learned and how
their checks went) and the engine. Talking to a project's crew, or to the
whole train, is one tap from the board or from a visit.

Why: the village made you walk to every house and every building to find out
what was going on, so checking in turned into a chore across ten screens.
On the train the work queues up for you. There is one thing on screen at a
time, one obvious place to act, and an empty table means you're done.

## The core loop

```
open the app
  -> the train rolls; towns pass with their real lights
  -> who's next? ── a crew member walks in and sits down
        ask       -> stamp it (go / edit / no + a note on their ticket)
        allow?    -> allow or deny
        hand-off  -> yes or no
        report    -> got it   (school, check, rule, money move)
        fault     -> fix this (starts agent-hub's crew on it) or not now
  -> they leave, the next one sits down
  -> empty table: "Nobody's waiting. Ride along."
  board  -> every line, freight, crew manifest, engine; tap a line to talk
  talk   -> one thread per project, or the whole train
```

## Kept, changed, dropped

- **Kept:** the crew's asks with approve / edit / reject and a note that goes
  back to the agent; allow / deny on a running chat; hall hand-offs; talking
  to a project's crew and to everyone; proof the crew learns; the money crew;
  the workshop's "fix this".
- **Changed:** asks, school, role checks, notes that became rules, money moves
  and hub faults are all *visits* in one queue, instead of five different
  screens. The house card became one line on the board and at the top of a
  talk. Hall, money, learning and workshop share one departure board.
- **Dropped, from this version:** moving houses in and out, pictures and
  voice in chats, music, the ledger, mail, run and parallel buttons, hall
  topics, push alerts and the Face ID setup. They're rare and still in the main
  hub, and leaving them out keeps the train calm. A report Keani has read is
  marked as read on this phone only (the hub has no "seen" for these yet).

## Real data only

Everything comes from the same hub API the main phone page uses, on the same
paired cookie. A town is lit only when the hub says a crew is working, a
visitor only sits down for something the hub really has, and an empty read
shows empty. The passing scenery, the sky following your local time and the
rocking of the car are decoration. They're never presented as activity.
