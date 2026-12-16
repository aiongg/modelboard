import type { FsUseCases } from '@modelboard/core';
import type { CreateDirResponse, ListDirsResponse } from '@modelboard/shared';
import { CreateDirInput, ListDirsQuery } from '@modelboard/shared';
import { Router } from 'express';
import { parseWith } from '../validate.ts';

export const fsRouter = (fs: FsUseCases): Router => {
  const router = Router();

  router.get('/dirs', async (req, res) => {
    const query = parseWith(ListDirsQuery, req.query);
    const response: ListDirsResponse = await fs.listDirs(query.path, query.machine ?? null);
    res.json(response);
  });

  router.post('/dirs', async (req, res) => {
    const input = parseWith(CreateDirInput, req.body);
    const response: CreateDirResponse = {
      path: await fs.createDir(input.parent, input.name, input.machine ?? null),
    };
    res.status(201).json(response);
  });

  return router;
};
