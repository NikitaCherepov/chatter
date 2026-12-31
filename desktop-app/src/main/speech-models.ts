import { ModelPackages, type Download, type FilePackage, type ModelPackageAction, type ModelPackageStatus } from './model-packages';
import manifest from './speech-model-manifest.json';

type PackageId = keyof typeof manifest;
export type SpeechModelId = Extract<PackageId, 'local' | 'gigaam' | 'gigaam-multi'>;
export type OptionalSpeechModel = Exclude<SpeechModelId, 'gigaam'>;
type DownloadablePackage = Exclude<PackageId, 'gigaam' | 'kitten-nano'>;
function isBundled(id: PackageId): id is 'gigaam' | 'kitten-nano' {
  return id === 'gigaam' || id === 'kitten-nano';
}
export type SpeechModelAction = ModelPackageAction;
export type SpeechModelStatus = ModelPackageStatus;
export type SpeechModelStatuses = Record<SpeechModelId, SpeechModelStatus>;

export class SpeechModels extends ModelPackages<PackageId, DownloadablePackage> {
  constructor(root: string, bundledModels: string, fetchFile: Download, specs: Record<PackageId, FilePackage> = manifest) {
    super(root, fetchFile, specs, { directory: bundledModels, includes: isBundled });
  }

  status(): SpeechModelStatuses {
    return { gigaam: this.packageStatus('gigaam'), local: this.packageStatus('local'), 'gigaam-multi': this.packageStatus('gigaam-multi') };
  }
}
