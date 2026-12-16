import type { ProjectFolderUseCases } from '@modelboard/core';
import type { FolderTreeResponse } from '@modelboard/shared';
import { FolderOpInput } from '@modelboard/shared';
import { Router } from 'express';
import { parseWith } from '../validate.ts';

/** The owner's project folders, mounted at `/project-folders`. Every instance has its own. */
export const projectFoldersRouter = (folders: ProjectFolderUseCases): Router => {
  const router = Router();

  router.get('/', async (_req, res) => {
    const response: FolderTreeResponse = { tree: await folders.getTree() };
    res.json(response);
  });

  router.post('/ops', async (req, res) => {
    const { op } = parseWith(FolderOpInput, req.body);
    const response: FolderTreeResponse = { tree: await folders.apply(op) };
    res.json(response);
  });

  return router;
};
