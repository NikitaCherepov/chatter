import type { ToolDefinition } from '../types.js';

/** Specialize image tools for the model that will actually execute this run. */
export function imageToolSchema<T extends ToolDefinition>(definition: T, supportsVision: boolean): T {
  const name = definition.function.name;
  if (name !== 'describe_image' && name !== 'suggest_widget' && name !== 'inspect_ui') return definition;
  const parameters = definition.function.parameters;
  const properties = { ...parameters.properties };
  let required = [...parameters.required ?? []].filter(key => key !== 'question');
  if (supportsVision) { delete properties.question; delete properties.image_mode; }
  else {
    // A non-vision subagent can inherit a vision parent's tool catalog.
    properties.question = { type: 'string', description: 'Task or question for the configured vision helper.' };
    properties.image_mode = { type: 'string', enum: ['auto', 'description'] };
    if (name === 'describe_image') required.push('question');
  }
  return { ...definition, function: { ...definition.function, parameters: { ...parameters, properties, required } } };
}
