/** The fields of the Topic form, shared by create and edit. */
import type { BcfExtensionsDto, BcfTopicDto } from "../../domain/bcfDtos.js";
import type { TopicFormValues } from "../../domain/topicForm.js";
import { make } from "../../lib/dom.js";

function option(value: string, label: string): HTMLOptionElement {
  const item = make("option", undefined, label);
  item.value = value;
  return item;
}

/**
 * A labelled select. Without `required`, a blank first option keeps the value
 * optional. A value that the project no longer offers is still shown, or
 * opening the form would silently reset it.
 */
function labelledSelect(
  label: string,
  values: readonly string[],
  selected?: string,
  required = false,
): { field: HTMLElement; select: HTMLSelectElement } {
  const field = make("label", "bcf-field", label);
  const select = make("select");
  if (!required) select.append(option("", `No ${label.toLowerCase()}`));
  const offered =
    values.includes(selected ?? "") || !selected
      ? values
      : [...values, selected];
  for (const value of offered) select.append(option(value, value));
  if (selected || !required) select.value = selected ?? "";
  field.append(select);
  return { field, select };
}

export interface TopicFormFields {
  /** The title, the description, and the selects, in form order. */
  elements: HTMLElement[];
  title: HTMLInputElement;
  values(): TopicFormValues;
}

/**
 * The inputs of the form. Extension-backed fields offer the labels that the
 * project's schema declares, so a value that the graph would refuse cannot be
 * submitted. BCF XML requires a status and a type, so neither offers an empty
 * choice. A Topic raised from a picture starts with the picture's name as its
 * title.
 */
export function topicFormFields(
  extensions: BcfExtensionsDto | undefined,
  existing?: BcfTopicDto,
  suggestedTitle = "",
): TopicFormFields {
  const title = make("input", "bcf-input");
  title.type = "text";
  title.placeholder = "Title";
  title.value = existing?.title ?? suggestedTitle;
  const description = make("textarea", "bcf-input");
  description.placeholder = "Description (optional)";
  description.value = existing?.description ?? "";
  const status = labelledSelect(
    "Status",
    extensions?.topic_status ?? [],
    existing?.topic_status,
    true,
  );
  const type = labelledSelect(
    "Type",
    extensions?.topic_type ?? [],
    existing?.topic_type,
    true,
  );
  const priority = labelledSelect(
    "Priority",
    extensions?.priority ?? [],
    existing?.priority,
  );
  const stage = labelledSelect(
    "Stage",
    extensions?.stage ?? [],
    existing?.stage,
  );
  const assignee = labelledSelect(
    "Assigned to",
    extensions?.users ?? [],
    existing?.assigned_to,
  );
  return {
    elements: [
      title,
      description,
      status.field,
      type.field,
      priority.field,
      stage.field,
      assignee.field,
    ],
    title,
    values: () => ({
      title: title.value,
      description: description.value,
      topic_status: status.select.value,
      topic_type: type.select.value,
      priority: priority.select.value,
      stage: stage.select.value,
      assigned_to: assignee.select.value,
    }),
  };
}
