import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError } from "../lib/errors.js";

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json(err.toJSON());
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Request validation failed.",
        details: {
          issues: err.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      },
    });
    return;
  }

  const syntaxErr = err as { type?: string; status?: number };
  if (syntaxErr?.type === "entity.parse.failed" || syntaxErr?.status === 400) {
    res.status(400).json({
      error: {
        code: "BAD_REQUEST",
        message: "Malformed JSON request body.",
      },
    });
    return;
  }

  console.error("[api] Unhandled error:", err);
  res.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message: "Internal server error.",
    },
  });
}
