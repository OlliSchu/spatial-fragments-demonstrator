import type { BcfCommentDto, BcfEventDto } from "./bcfDtos.js";

/**
 * A Topic's activity feed: its comments and its history in one order.
 *
 * The two come from different routes and neither is the whole story. A comment
 * says what someone wrote; an event says what someone changed. Reading them
 * apart makes the reader interleave two lists by timestamp themselves, so the
 * viewer does it once, here, where it can be tested without a DOM.
 */

export interface TimelineComment {
  kind: "comment";
  date: string;
  author: string;
  text: string;
}

export interface TimelineEvent {
  kind: "event";
  date: string;
  author: string;
  /** Already phrased for display, one line per action. */
  changes: string[];
}

export type TimelineItem = TimelineComment | TimelineEvent;

/**
 * How each BCF event type reads in a sentence.
 *
 * An unknown type still has to appear: the service derives its types from what
 * the graph records, and a viewer that silently dropped an unrecognised event
 * would hide history rather than admit it does not have a phrase for it. The
 * fallback turns `some_new_thing_updated` into "Some new thing updated".
 */
const EVENT_LABELS: Readonly<Record<string, string>> = {
  topic_created: "Topic created",
  comment_created: "Comment added",
  title_updated: "Title",
  description_updated: "Description",
  status_updated: "Status",
  type_updated: "Type",
  priority_updated: "Priority",
  stage_updated: "Stage",
  label_added: "Label added",
  label_removed: "Label removed",
  assigned_to_updated: "Assigned to",
  due_date_updated: "Due date",
  comment_text_updated: "Comment text",
  viewpoint_updated: "Viewpoint",
};

function humanize(type: string): string {
  const words = type.replace(/_/gu, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Free-text fields whose new value the feed does not repeat.
 *
 * The current text is already shown, in full, by the comment or the Topic
 * description right above. Printing it again as "Comment text → …" says
 * nothing the reader cannot see and pushes the rest of the history off screen.
 * A short field such as a status is different: its value is the whole point of
 * the event, so it is kept.
 */
const RESTATED_FIELDS: ReadonlySet<string> = new Set([
  "comment_text_updated",
  "description_updated",
]);

/**
 * Phrases one action.
 *
 * A creation has no value and reads as a statement on its own. A field change
 * reads as "Field → new value", which is short enough for the panel and still
 * says which field moved and what it became.
 */
export function describeEventAction(action: {
  type: string;
  value: string | null;
}): string {
  const label = EVENT_LABELS[action.type] ?? humanize(action.type);
  if (action.value === null || action.value === "") return label;
  if (RESTATED_FIELDS.has(action.type)) return `${label} edited`;
  return `${label} → ${action.value}`;
}

/**
 * Merges comments and events into one feed, oldest first.
 *
 * `comment_created` is dropped when the Comment itself is in the feed: the
 * comment is already shown, with its text, so an event repeating that it was
 * created would be a second entry for one thing. A creation event whose Comment
 * is missing is kept, because then it is the only trace of it.
 */
export function buildTopicTimeline(input: {
  comments: readonly BcfCommentDto[];
  topicEvents: readonly BcfEventDto[];
  /** The project's Comment events; the ones for other Topics are ignored. */
  commentEvents: readonly BcfEventDto[];
  topicGuid: string;
}): TimelineItem[] {
  const commentGuids = new Set(input.comments.map((comment) => comment.guid));

  const items: TimelineItem[] = input.comments.map((comment) => ({
    kind: "comment",
    date: comment.date,
    author: comment.author,
    text: comment.comment,
  }));

  const relevant = [
    ...input.topicEvents,
    ...input.commentEvents.filter(
      (event) => event.topic_guid === input.topicGuid,
    ),
  ];

  for (const event of relevant) {
    const actions = event.events.filter(
      (action) =>
        !(
          action.type === "comment_created" &&
          event.comment_guid !== undefined &&
          commentGuids.has(event.comment_guid)
        ),
    );
    if (actions.length === 0) continue;
    items.push({
      kind: "event",
      date: event.date,
      author: event.author,
      changes: actions.map(describeEventAction),
    });
  }

  // Oldest first, so the Topic reads from its creation downward and a new entry
  // appears at the bottom where the comment box is. Comments sort before events
  // at an identical timestamp: a comment is the thing itself, the event is
  // commentary on it.
  return items.sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      Number(left.kind === "event") - Number(right.kind === "event"),
  );
}
