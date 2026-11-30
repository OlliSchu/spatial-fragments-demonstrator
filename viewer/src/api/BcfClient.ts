import type { EndpointConfiguration } from "./endpoints.js";
import type {
  BcfCommentDto,
  BcfEventDto,
  BcfExtensionsDto,
  BcfHealthDto,
  BcfProjectDto,
  BcfTopicDto,
  BcfViewpointDto,
  CreateCommentDto,
  CreateTopicDto,
  CreateViewpointDto,
  GraphHealthDto,
  UpdateTopicDto,
} from "../domain/bcfDtos.js";

export class BcfRequestError extends Error {
  override readonly name = "BcfRequestError";

  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { accept: "application/json", ...init?.headers },
    });
  } catch (cause) {
    throw new BcfRequestError(
      `The service at ${url} is unavailable: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      message?: string;
      violations?: Array<{ message: string }>;
    };
    // A 422 carries the SHACL messages that explain why the graph refused the
    // write. Dropping them would leave the user with "422" and no reason.
    const detail = body.violations?.length
      ? `${body.message ?? "The graph refused this change."} ${body.violations
          .map((violation) => violation.message)
          .join(" ")}`
      : body.message;
    throw new BcfRequestError(
      detail ?? `Request ${url} failed with status ${response.status}.`,
      response.status,
    );
  }
  return (await response.json()) as T;
}

function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  return request<T>(url, { signal });
}

function postJson<T>(url: string, body: unknown): Promise<T> {
  return request<T>(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export class BcfClient {
  private reads = new AbortController();
  private writeCount = 0;
  private suspended = false;

  constructor(private readonly endpoints: EndpointConfiguration) {}

  get writeInProgress(): boolean {
    return this.writeCount > 0;
  }

  /** Aborts all reads and starts an isolated request session. */
  newRequestSession(): void {
    this.reads.abort();
    this.reads = new AbortController();
  }

  suspend(): void {
    this.suspended = true;
    this.reads.abort();
  }

  resume(): void {
    this.suspended = false;
    this.newRequestSession();
  }

  private read<T>(url: string): Promise<T> {
    if (this.suspended) {
      return Promise.reject(
        new BcfRequestError(
          "BCF requests are disabled in Provenance and Evaluation mode.",
        ),
      );
    }
    return getJson<T>(url, this.reads.signal);
  }

  private async write<T>(operation: () => Promise<T>): Promise<T> {
    if (this.suspended) {
      throw new BcfRequestError(
        "BCF requests are disabled in Provenance and Evaluation mode.",
      );
    }
    this.writeCount += 1;
    try {
      return await operation();
    } finally {
      this.writeCount -= 1;
    }
  }

  projects(): Promise<BcfProjectDto[]> {
    return this.read(`${this.endpoints.bcfRoot}/projects`);
  }

  /** Admin reload also runs when BCF reads are suspended. */
  async reloadProjection(): Promise<void> {
    await fetch(this.endpoints.bcfReload, { method: "POST" }).catch(
      () => undefined,
    );
  }

  topics(projectId: string): Promise<BcfTopicDto[]> {
    return this.read(
      `${this.endpoints.bcfRoot}/projects/${encodeURIComponent(projectId)}/topics`,
    );
  }

  extensions(projectId: string): Promise<BcfExtensionsDto> {
    return this.read(
      `${this.endpoints.bcfRoot}/projects/${encodeURIComponent(projectId)}/extensions`,
    );
  }

  comments(projectId: string, topicId: string): Promise<BcfCommentDto[]> {
    return this.read(
      `${this.endpoints.bcfRoot}/projects/${encodeURIComponent(projectId)}/topics/${encodeURIComponent(topicId)}/comments`,
    );
  }

  /**
   * A Topic's history, derived by the service from statement provenance.
   *
   * Comment events are fetched per project rather than per Comment: one Topic
   * may hold many Comments, and the project collection answers in a single
   * request instead of one per Comment.
   */
  topicEvents(projectId: string, topicId: string): Promise<BcfEventDto[]> {
    return this.read(
      `${this.endpoints.bcfRoot}/projects/${encodeURIComponent(projectId)}/topics/${encodeURIComponent(topicId)}/events`,
    );
  }

  commentEvents(projectId: string): Promise<BcfEventDto[]> {
    return this.read(
      `${this.endpoints.bcfRoot}/projects/${encodeURIComponent(projectId)}/topics/comments/events`,
    );
  }

  viewpoints(projectId: string, topicId: string): Promise<BcfViewpointDto[]> {
    return this.read(
      `${this.endpoints.bcfRoot}/projects/${encodeURIComponent(projectId)}/topics/${encodeURIComponent(topicId)}/viewpoints`,
    );
  }

  /**
   * Where a Viewpoint's snapshot is served, as BCF defines the route.
   *
   * A URL rather than the bytes: an `img` element fetches, decodes and caches
   * an image better than anything this client could do by reading the body into
   * a blob URL that then has to be revoked.
   */
  snapshotUrl(projectId: string, topicId: string, viewpointId: string): string {
    return (
      `${this.endpoints.bcfRoot}/projects/${encodeURIComponent(projectId)}` +
      `/topics/${encodeURIComponent(topicId)}` +
      `/viewpoints/${encodeURIComponent(viewpointId)}/snapshot`
    );
  }

  /**
   * The creation commands.
   *
   * These go to the BCF service, never to the graph. The service routes them
   * through the Graph Gateway mutation pipeline, which is where SHACL
   * validation and provenance happen; the viewer must not send SPARQL Update
   *.
   */
  createTopic(projectId: string, topic: CreateTopicDto): Promise<BcfTopicDto> {
    return this.write(() =>
      postJson(
        `${this.endpoints.bcfRoot}/projects/${encodeURIComponent(projectId)}/topics`,
        topic,
      ),
    );
  }

  updateTopic(
    projectId: string,
    topicId: string,
    topic: UpdateTopicDto,
  ): Promise<BcfTopicDto> {
    return this.write(() =>
      request(
        `${this.endpoints.bcfRoot}/projects/${encodeURIComponent(projectId)}/topics/${encodeURIComponent(topicId)}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(topic),
        },
      ),
    );
  }

  createComment(
    projectId: string,
    topicId: string,
    comment: CreateCommentDto,
  ): Promise<BcfCommentDto> {
    return this.write(() =>
      postJson(
        `${this.endpoints.bcfRoot}/projects/${encodeURIComponent(projectId)}/topics/${encodeURIComponent(topicId)}/comments`,
        comment,
      ),
    );
  }

  createViewpoint(
    projectId: string,
    topicId: string,
    viewpoint: CreateViewpointDto,
  ): Promise<BcfViewpointDto> {
    return this.write(() =>
      postJson(
        `${this.endpoints.bcfRoot}/projects/${encodeURIComponent(projectId)}/topics/${encodeURIComponent(topicId)}/viewpoints`,
        viewpoint,
      ),
    );
  }

  graphHealth(): Promise<GraphHealthDto> {
    return this.read(this.endpoints.graphHealth);
  }

  bcfHealth(): Promise<BcfHealthDto> {
    return this.read(this.endpoints.bcfHealth);
  }
}
