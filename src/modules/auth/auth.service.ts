import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { User, Prisma } from "../../generated/prisma/client.js";
import { config } from "../../config/index.js";
import prisma from "../../config/prisma.js";
import { logger } from "../../config/logger.config.js";
import { ConflictError, UnauthorizedError } from "../../shared/errors.js";
import { JwtPayloadSchema } from "../../shared/schemas.js";
import type { RegisterInput, LoginInput, RefreshInput } from "./auth.schema.js";

function generateTokens(user: User) {
  const accessPayload = {
    sub: user.id,
    email: user.email,
    type: "access" as const,
  };
  const refreshPayload = {
    sub: user.id,
    email: user.email,
    type: "refresh" as const,
    jti: randomUUID(),
  };
  const accessToken = jwt.sign(accessPayload, config.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: config.JWT_EXPIRES_IN,
  } as jwt.SignOptions);
  const refreshToken = jwt.sign(refreshPayload, config.JWT_REFRESH_SECRET, {
    algorithm: "HS256",
    expiresIn: config.JWT_REFRESH_EXPIRES_IN,
  } as jwt.SignOptions);
  return { accessToken, refreshToken };
}

export async function register(input: RegisterInput) {
  const passwordHash = await bcrypt.hash(input.password, config.BCRYPT_ROUNDS);
  const email = input.email.toLowerCase();

  let user: User;
  try {
    user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        displayName: input.displayName,
      },
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      const error = new ConflictError("Email already exists");
      error.code = "EMAIL_ALREADY_EXISTS";
      throw error;
    }
    throw err;
  }

  const { accessToken, refreshToken } = generateTokens(user);

  logger.info({ userId: user.id, email: user.email }, "auth.register");

  const { passwordHash: _pw, ...userWithoutPassword } = user;
  return { user: userWithoutPassword, accessToken, refreshToken };
}

export async function login(input: LoginInput) {
  const email = input.email.toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    logger.warn({ email: input.email }, "auth.login_failed");
    const error = new UnauthorizedError("Invalid credentials");
    error.code = "INVALID_CREDENTIALS";
    throw error;
  }

  const valid = await bcrypt.compare(input.password, user.passwordHash);

  if (!valid) {
    logger.warn({ email: input.email }, "auth.login_failed");
    const error = new UnauthorizedError("Invalid credentials");
    error.code = "INVALID_CREDENTIALS";
    throw error;
  }

  const { accessToken, refreshToken } = generateTokens(user);

  const { passwordHash: _pw, ...userWithoutPassword } = user;
  return { user: userWithoutPassword, accessToken, refreshToken };
}

export async function refresh(input: RefreshInput) {
  let payload: {
    sub: string;
    email: string;
    type: string;
    iat: number;
    exp: number;
  };
  try {
    const raw = jwt.verify(input.refreshToken, config.JWT_REFRESH_SECRET, {
      algorithms: ["HS256"],
    });
    payload = JwtPayloadSchema.parse(raw);
    if (payload.type !== "refresh") {
      throw new Error("Not a refresh token");
    }
  } catch {
    const error = new UnauthorizedError("Invalid refresh token");
    error.code = "INVALID_REFRESH_TOKEN";
    throw error;
  }

  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user) {
    const error = new UnauthorizedError("Invalid refresh token");
    error.code = "INVALID_REFRESH_TOKEN";
    throw error;
  }

  const { accessToken, refreshToken } = generateTokens(user);

  const { passwordHash: _pw, ...userWithoutPassword } = user;
  return { user: userWithoutPassword, accessToken, refreshToken };
}
