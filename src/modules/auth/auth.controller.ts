import { Request, Response } from "express";
import { RegisterSchema, LoginSchema, RefreshSchema } from "./auth.schema.js";
import * as authService from "./auth.service.js";

export async function register(req: Request, res: Response) {
  const input = RegisterSchema.parse(req.body);
  const result = await authService.register(input);
  res.status(201).json({ data: result });
}

export async function login(req: Request, res: Response) {
  const input = LoginSchema.parse(req.body);
  const result = await authService.login(input);
  res.status(200).json({ data: result });
}

export async function refresh(req: Request, res: Response) {
  const input = RefreshSchema.parse(req.body);
  const result = await authService.refresh(input);
  res.status(200).json({ data: result });
}
