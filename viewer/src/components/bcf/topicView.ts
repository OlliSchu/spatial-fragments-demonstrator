/** The read-only parts of a Topic in the BCF panel. */
import type { BcfTopicDto } from "../../domain/bcfDtos.js";
import type { buildTopicTimeline } from "../../domain/topicTimeline.js";
import { make } from "../../lib/dom.js";

type TimelineItem = ReturnType<typeof buildTopicTimeline>[number];

/**
 * The fields of a Topic, in the order of the edit form, so what you read here
 * and what you would change there line up. Every field is listed, also without
 * a value: "Not set" is worth seeing, and a row that comes and goes makes the
 * panel jump between Topics.
 */
export function topicFacts(topic: BcfTopicDto): HTMLElement {
  const facts = make("dl", "topic-facts");
  for (const [name, value] of [
    ["Status", topic.topic_status],
    ["Type", topic.topic_type],
    ["Priority", topic.priority],
    ["Stage", topic.stage],
    ["Assigned to", topic.assigned_to],
  ] as const) {
    const description = make("dd", value ? undefined : "unset");
    description.textContent = value || "Not set";
    facts.append(make("dt", undefined, name), description);
  }
  return facts;
}

/** The description and the last edit of a Topic, where they exist. */
export function topicNotes(topic: BcfTopicDto): HTMLElement[] {
  const notes: HTMLElement[] = [];
  if (topic.description) {
    notes.push(make("p", "topic-description", topic.description));
  }
  // Derived from the revision activity, so it appears only once the Topic has
  // been edited.
  if (topic.modified_date) {
    const by = topic.modified_author ? ` by ${topic.modified_author}` : "";
    notes.push(
      make(
        "p",
        "topic-modified",
        `Edited ${new Date(topic.modified_date).toLocaleString()}${by}`,
      ),
    );
  }
  return notes;
}

function timelineEntry(item: TimelineItem): HTMLElement {
  const byline = `${item.author} · ${new Date(item.date).toLocaleString()}`;
  if (item.kind === "comment") {
    const comment = make("blockquote", undefined, item.text);
    comment.append(make("cite", undefined, byline));
    return comment;
  }
  const entry = make("div", "timeline-event");
  for (const change of item.changes) {
    entry.append(make("p", "timeline-change", change));
  }
  entry.append(make("cite", undefined, byline));
  return entry;
}

/**
 * Comments and history in one feed. What someone wrote and what someone
 * changed are both part of the Topic's story, in one order.
 */
export function topicTimeline(items: readonly TimelineItem[]): HTMLElement[] {
  return items.map(timelineEntry);
}
