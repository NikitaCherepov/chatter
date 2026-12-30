const covers = import.meta.glob<string>('./*.webp', { eager: true, import: 'default' });

export function starterCover(project?: { id: string; builtin?: boolean }) {
  return project?.builtin ? covers[`./${project.id}.webp`] : undefined;
}
