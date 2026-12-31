import { ModelPackages, type Download } from './model-packages';
import manifest from './local-model-manifest.json';

export type LocalModelPackageId = keyof typeof manifest;

export class LocalModelPackages extends ModelPackages<LocalModelPackageId> {
  constructor(root: string, fetchFile: Download) {
    super(root, fetchFile, manifest);
  }
}
