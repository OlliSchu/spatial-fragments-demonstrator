/** What the Topic form holds, and the request bodies that it becomes. */
import type { BcfTopicDto, CreateTopicDto, UpdateTopicDto } from "./bcfDtos.js";

/** The values of the Topic form. An empty string is "not set". */
export interface TopicFormValues {
  title: string;
  description: string;
  topic_status: string;
  topic_type: string;
  priority: string;
  stage: string;
  assigned_to: string;
}

const SELECT_FIELDS = [
  "topic_status",
  "topic_type",
  "priority",
  "stage",
  "assigned_to",
] as const;

/** The body of a new Topic. An empty field is left out. */
export function newTopic(values: TopicFormValues): CreateTopicDto {
  const topic: CreateTopicDto = { title: values.title.trim() };
  if (values.description.trim()) topic.description = values.description.trim();
  for (const field of SELECT_FIELDS) {
    if (values[field]) topic[field] = values[field];
  }
  return topic;
}

/**
 * The fields that the user changed, and nothing else.
 *
 * A BCF update replaces exactly the fields it names, so an untouched field in
 * the body would rewrite it to its current value and make every save look like
 * an edit of everything.
 */
export function topicChanges(
  existing: BcfTopicDto,
  values: TopicFormValues,
): UpdateTopicDto {
  const changes: UpdateTopicDto = {};
  if (values.title.trim() !== existing.title) {
    changes.title = values.title.trim();
  }
  if (values.description.trim() !== (existing.description ?? "")) {
    changes.description = values.description.trim();
  }
  for (const field of SELECT_FIELDS) {
    if (values[field] !== (existing[field] ?? "")) {
      changes[field] = values[field];
    }
  }
  return changes;
}
