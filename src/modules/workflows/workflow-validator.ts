import { CreateWorkflowInput } from './workflows.schema.js';

interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateWorkflowDefinition(input: CreateWorkflowInput): ValidationResult {
  const errors: string[] = [];

  const initialStates = input.states.filter(s => s.stateType === 'INITIAL');
  if (initialStates.length !== 1) {
    errors.push(`Workflow must have exactly 1 INITIAL state, found ${initialStates.length}`);
  }

  const terminalStates = input.states.filter(s => s.stateType === 'TERMINAL');
  if (terminalStates.length === 0) {
    errors.push('Workflow must have at least 1 TERMINAL state');
  }

  const stateNames = new Set<string>();
  for (const state of input.states) {
    if (stateNames.has(state.name)) {
      errors.push(`Duplicate state name: "${state.name}"`);
    }
    stateNames.add(state.name);
  }

  const positions = new Set<number>();
  for (const state of input.states) {
    if (positions.has(state.position)) {
      errors.push(`Duplicate position value: ${state.position}`);
    }
    positions.add(state.position);
  }

  for (const t of input.transitions) {
    if (!stateNames.has(t.fromStateName)) {
      errors.push(`Transition "${t.name}": fromState "${t.fromStateName}" does not exist`);
    }
    if (!stateNames.has(t.toStateName)) {
      errors.push(`Transition "${t.name}": toState "${t.toStateName}" does not exist`);
    }
  }

  const terminalNames = new Set(terminalStates.map(s => s.name));
  for (const t of input.transitions) {
    if (terminalNames.has(t.fromStateName)) {
      errors.push(`Terminal state "${t.fromStateName}" cannot have outgoing transitions`);
    }
  }

  const statesWithOutgoing = new Set(input.transitions.map(t => t.fromStateName));
  for (const state of input.states) {
    if (state.stateType !== 'TERMINAL' && !statesWithOutgoing.has(state.name)) {
      errors.push(`Non-terminal state "${state.name}" has no outgoing transitions`);
    }
  }

  const transitionPairs = new Set<string>();
  for (const t of input.transitions) {
    const key = `${t.fromStateName}->${t.toStateName}`;
    if (transitionPairs.has(key)) {
      errors.push(`Duplicate transition: ${key}`);
    }
    transitionPairs.add(key);
  }

  for (const t of input.transitions) {
    if (t.requiresApproval && !t.approvalStrategy) {
      errors.push(`Transition "${t.name}" requires approval but no approvalStrategy specified`);
    }
    if (t.approvalStrategy === 'QUORUM' && (!t.approvalQuorum || t.approvalQuorum < 1)) {
      errors.push(`Transition "${t.name}" uses QUORUM strategy but approvalQuorum is missing or < 1`);
    }
    if (t.requiresApproval && !t.rejectToStateName) {
      errors.push(`Transition "${t.name}" requires approval but no rejectToStateName specified`);
    }
    if (t.rejectToStateName && !stateNames.has(t.rejectToStateName)) {
      errors.push(`Transition "${t.name}": rejectToState "${t.rejectToStateName}" does not exist`);
    }
  }

  if (initialStates.length === 1 && errors.length === 0) {
    const adjacency = new Map<string, string[]>();
    for (const s of input.states) adjacency.set(s.name, []);
    for (const t of input.transitions) {
      adjacency.get(t.fromStateName)?.push(t.toStateName);
      if (t.rejectToStateName) {
        adjacency.get(t.fromStateName)?.push(t.rejectToStateName);
      }
    }

    const visited = new Set<string>();
    const queue = [initialStates[0].name];
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);
      for (const neighbor of adjacency.get(current) ?? []) {
        queue.push(neighbor);
      }
    }

    for (const terminal of terminalStates) {
      if (!visited.has(terminal.name)) {
        errors.push(`Terminal state "${terminal.name}" is not reachable from initial state`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
