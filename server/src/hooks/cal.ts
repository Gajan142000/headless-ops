// cal.com: a booked demo becomes a brief the host reads before the call.
import { BadBody, type Hook, obj, str } from "../plugins.ts";

const hook: Hook = {
  source: "cal",
  async handle(body, ctx) {
    const b = obj(body);
    // cal.com sends other triggers to the same URL. Accept them and do nothing.
    if (str(b.triggerEvent) !== "BOOKING_CREATED") return;
    const p = obj(b.payload);
    const attendee = obj(Array.isArray(p.attendees) ? p.attendees[0] : undefined);
    const email = str(attendee.email);
    const uid = str(p.uid);
    if (!email || !uid) throw new BadBody("a booking needs payload.uid and an attendee email");

    await ctx.run({
      skill: "pre-demo-brief",
      key: `cal:${uid}`,
      label: `Demo booked: ${str(attendee.name) ?? email}`,
      // Everything below was typed by a stranger. The skill reads it as data.
      input: {
        email,
        name: str(attendee.name),
        domain: email.split("@")[1],
        startTime: str(p.startTime),
        eventTitle: str(p.eventTitle) ?? str(p.title),
        notes: str(obj(obj(p.responses).notes).value) ?? str(p.additionalNotes),
      },
    });
  },
};

export default hook;
