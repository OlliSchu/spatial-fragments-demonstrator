import type { ProjectWriteContext } from "../domain/writeContext.js";

/**
 * Who a write is attributed to.
 *
 * This proof of concept has no authentication. Provenance must
 * name the authenticated originating actor and rules out a service identity as
 * a substitute, so the seeded actor here is a deliberate, documented gap rather
 * than an oversight. Everything downstream
 * already takes the actor as an input, so replacing this module with a real
 * identity source changes nothing else.
 *
 * The actor is resolved once per request. Alternating actors must not change
 * inside a single creation pass, or one Topic's domain triples and its
 * provenance activity would disagree about who wrote them.
 *
 * A client can name the user of a request with `Authorization: Bearer <user>`,
 * where `<user>` is a label of a project user, for example its
 * `dcterms:identifier`. This is the form of the OAuth2 token that the BCF API
 * defines, but the service does not verify the token. It only selects a user
 * of the project. Without the header, the configuration selects the user.
 */
export interface ResolvedActor {
  iri: string;
  name?: string;
}

export interface ActorPoolOptions {
  /** Candidate agent IRIs, in order. */
  actorIris: string[];
  /** Pins one actor. Overrides rotation. */
  pinnedActorIri?: string;
}

export class ActorConfigurationError extends Error {
  override readonly name = "ActorConfigurationError";
}

/** The request names a user that the project does not declare. */
export class UnknownUserError extends Error {
  override readonly name = "UnknownUserError";
}

/** The user that `Authorization: Bearer <user>` names, if the header has one. */
export function readRequestedUser(
  authorization: string | undefined,
): string | undefined {
  const match = /^Bearer\s+(.+)$/iu.exec(authorization?.trim() ?? "");
  return match?.[1]?.trim() || undefined;
}

export function readActorOptions(
  env: NodeJS.ProcessEnv = process.env,
): ActorPoolOptions {
  const configured = (env.BCF_WRITE_ACTORS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  return {
    actorIris: configured,
    ...(env.BCF_WRITE_ACTOR
      ? { pinnedActorIri: env.BCF_WRITE_ACTOR.trim() }
      : {}),
  };
}

/**
 * Chooses the actor for one request.
 *
 * With no configuration the pool is the project's own declared users, so a
 * fresh checkout can write without setup. A configured actor must still be a
 * project user: the ExtensionSchema shape requires `bcfOWL:hasUser` to be a
 * `prov:Agent`, and attributing a change to someone the project does not know
 * would produce provenance that no reader can resolve to a name.
 */
export class ActorPool {
  private cursor = 0;

  constructor(private readonly options: ActorPoolOptions) {}

  resolve(context: ProjectWriteContext, requestedUser?: string): ResolvedActor {
    const projectUsers = [...new Set(context.users.values())].sort();
    if (projectUsers.length === 0) {
      throw new ActorConfigurationError(
        "The project declares no users, so a write cannot be attributed to anyone.",
      );
    }

    if (requestedUser !== undefined) {
      const requested = context.users.get(requestedUser);
      if (!requested) {
        throw new UnknownUserError(
          `${JSON.stringify(requestedUser)} is not a user of this project.`,
        );
      }
      return { iri: requested, ...nameOf(context, requested) };
    }

    const pinned = this.options.pinnedActorIri;
    if (pinned) {
      if (!projectUsers.includes(pinned)) {
        throw new ActorConfigurationError(
          `BCF_WRITE_ACTOR <${pinned}> is not a user of this project.`,
        );
      }
      return { iri: pinned, ...nameOf(context, pinned) };
    }

    const candidates = this.options.actorIris.filter((candidate) =>
      projectUsers.includes(candidate),
    );
    if (this.options.actorIris.length > 0 && candidates.length === 0) {
      throw new ActorConfigurationError(
        "No configured BCF_WRITE_ACTORS is a user of this project.",
      );
    }

    const pool = candidates.length > 0 ? candidates : projectUsers;
    const chosen = pool[this.cursor % pool.length]!;
    this.cursor += 1;
    return { iri: chosen, ...nameOf(context, chosen) };
  }
}

function nameOf(
  context: ProjectWriteContext,
  actorIri: string,
): { name?: string } {
  for (const [label, iri] of context.users) {
    if (iri === actorIri && label !== actorIri) return { name: label };
  }
  return {};
}
