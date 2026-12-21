import type { NextFunction, Request, Response } from "express";
import { AppError } from "../lib/errors.js";
import {
  authenticateToken,
  type UserProfile,
} from "../services/authService.js";

declare global {
  namespace Express {
    interface Request {
      user?: UserProfile;
      bearerToken?: string;
    }
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new AppError(
        401,
        "UNAUTHORIZED",
        "Missing Authorization: Bearer <token> header."
      );
    }
    const user = await authenticateToken(token);
    if (!user) {
      throw new AppError(401, "UNAUTHORIZED", "Invalid or expired token.");
    }
    req.user = user;
    req.bearerToken = token;
    next();
  } catch (err) {
    next(err);
  }
}

export async function optionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (token) {
      const user = await authenticateToken(token);
      if (user) {
        req.user = user;
        req.bearerToken = token;
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}
