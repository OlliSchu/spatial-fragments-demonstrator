/** Maps the errors of the service to the status and the body of the answer. */
import type { NextFunction, Request, Response } from "express";

import { BcfError } from "../domain/bcfError.js";
import { CameraPoseError } from "../domain/cameraPose.js";
import { BcfRequestError } from "../domain/updateCommands.js";
import {
  ActorConfigurationError,
  UnknownUserError,
} from "../services/actors.js";
import { ViewpointReframeError } from "../services/projectExport.js";
import { MutationRefused } from "../services/writes.js";

/** The status of a known error, or 500. */
function statusOf(error: Error): number {
  if (error instanceof BcfError || error instanceof BcfRequestError) {
    return error.status;
  }
  if (error instanceof MutationRefused) return error.status;
  if (error instanceof CameraPoseError) return 400;
  if (error instanceof UnknownUserError) return 401;
  if (error instanceof ViewpointReframeError) return 502;
  if (error instanceof ActorConfigurationError) return 500;
  return 500;
}

/**
 * Answers with `{ message }`. A SHACL rejection is reported with the
 * constraint messages too, so a client can tell "the graph refuses this"
 * from "the request was malformed".
 */
export function errorResponse(
  error: Error,
  _request: Request,
  response: Response,
  _next: NextFunction,
): void {
  const violations =
    error instanceof MutationRefused && error.violations.length > 0
      ? { violations: error.violations }
      : {};
  response
    .status(statusOf(error))
    .json({ message: error.message, ...violations });
}
