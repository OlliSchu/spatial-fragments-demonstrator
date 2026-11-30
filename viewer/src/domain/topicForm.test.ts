import assert from "node:assert/strict";
import test from "node:test";

import type { BcfTopicDto } from "./bcfDtos.js";
import { newTopic, topicChanges, type TopicFormValues } from "./topicForm.js";

const values: TopicFormValues = {
  title: " Crack ",
  description: "",
  topic_status: "Open",
  topic_type: "Defect",
  priority: "",
  stage: "",
  assigned_to: "",
};

test("a new Topic leaves out the empty fields", () => {
  assert.deepEqual(newTopic(values), {
    title: "Crack",
    topic_status: "Open",
    topic_type: "Defect",
  });
});

test("an edit names only the changed fields", () => {
  const existing = {
    guid: "t1",
    title: "Crack",
    topic_status: "Open",
    topic_type: "Defect",
  } as BcfTopicDto;
  assert.deepEqual(topicChanges(existing, values), {});
  assert.deepEqual(
    topicChanges(existing, { ...values, topic_status: "Closed", stage: "" }),
    { topic_status: "Closed" },
  );
  assert.deepEqual(topicChanges({ ...existing, priority: "High" }, values), {
    priority: "",
  });
});
