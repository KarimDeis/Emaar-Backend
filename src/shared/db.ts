import prisma from '../config/prisma.js';
import { Prisma } from '../generated/prisma/client.js';

export type TxClient = Prisma.TransactionClient;

export const db = (tx?: TxClient) => tx || prisma;
