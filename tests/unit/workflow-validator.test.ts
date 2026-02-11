import { validateWorkflowDefinition } from '../../src/modules/workflows/workflow-validator';
import type { CreateWorkflowInput } from '../../src/modules/workflows/workflows.schema';

function buildWorkflow(overrides: Partial<CreateWorkflowInput> = {}): CreateWorkflowInput {
  return {
    name: 'Invoice Approval',
    states: [
      { name: 'Draft', stateType: 'INITIAL' as const, position: 0 },
      { name: 'Review', stateType: 'INTERMEDIATE' as const, position: 1 },
      { name: 'Approved', stateType: 'TERMINAL' as const, position: 2 },
    ],
    transitions: [
      { name: 'Submit', fromStateName: 'Draft', toStateName: 'Review', requiresApproval: false },
      { name: 'Approve', fromStateName: 'Review', toStateName: 'Approved', requiresApproval: false },
    ],
    ...overrides,
  } as CreateWorkflowInput;
}

describe('validateWorkflowDefinition', () => {
  it('accepts a valid workflow', () => {
    const result = validateWorkflowDefinition(buildWorkflow());
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it('rejects when there is no INITIAL state', () => {
    const result = validateWorkflowDefinition(buildWorkflow({
      states: [
        { name: 'Review', stateType: 'INTERMEDIATE' as const, position: 0 },
        { name: 'Done', stateType: 'TERMINAL' as const, position: 1 },
      ],
      transitions: [
        { name: 'Finish', fromStateName: 'Review', toStateName: 'Done', requiresApproval: false },
      ],
    }));
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining('INITIAL')]),
    );
  });

  it('rejects when there is no TERMINAL state', () => {
    const result = validateWorkflowDefinition(buildWorkflow({
      states: [
        { name: 'Draft', stateType: 'INITIAL' as const, position: 0 },
        { name: 'Review', stateType: 'INTERMEDIATE' as const, position: 1 },
      ],
      transitions: [
        { name: 'Submit', fromStateName: 'Draft', toStateName: 'Review', requiresApproval: false },
      ],
    }));
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining('TERMINAL')]),
    );
  });

  it('rejects duplicate state names', () => {
    const result = validateWorkflowDefinition(buildWorkflow({
      states: [
        { name: 'Draft', stateType: 'INITIAL' as const, position: 0 },
        { name: 'Draft', stateType: 'INTERMEDIATE' as const, position: 1 },
        { name: 'Done', stateType: 'TERMINAL' as const, position: 2 },
      ],
    }));
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining('Duplicate state name')]),
    );
  });

  it('rejects transitions that reference a non-existent state', () => {
    const result = validateWorkflowDefinition(buildWorkflow({
      transitions: [
        { name: 'Submit', fromStateName: 'Draft', toStateName: 'Review', requiresApproval: false },
        { name: 'Ghost', fromStateName: 'Review', toStateName: 'Nowhere', requiresApproval: false },
      ],
    }));
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining('Nowhere')]),
    );
  });

  it('rejects outgoing transitions from terminal states', () => {
    const result = validateWorkflowDefinition(buildWorkflow({
      transitions: [
        { name: 'Submit', fromStateName: 'Draft', toStateName: 'Review', requiresApproval: false },
        { name: 'Approve', fromStateName: 'Review', toStateName: 'Approved', requiresApproval: false },
        { name: 'Reopen', fromStateName: 'Approved', toStateName: 'Draft', requiresApproval: false },
      ],
    }));
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining('Terminal state')]),
    );
  });

  it('rejects unreachable terminal states', () => {
    const result = validateWorkflowDefinition(buildWorkflow({
      states: [
        { name: 'Draft', stateType: 'INITIAL' as const, position: 0 },
        { name: 'Review', stateType: 'INTERMEDIATE' as const, position: 1 },
        { name: 'Approved', stateType: 'TERMINAL' as const, position: 2 },
        { name: 'Archived', stateType: 'TERMINAL' as const, position: 3 },
      ],
      transitions: [
        { name: 'Submit', fromStateName: 'Draft', toStateName: 'Review', requiresApproval: false },
        { name: 'Approve', fromStateName: 'Review', toStateName: 'Approved', requiresApproval: false },
        // Archived is unreachable - no transition leads to it
      ],
    }));
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining('Archived')]),
    );
  });

  it('rejects approval transition without a strategy', () => {
    const result = validateWorkflowDefinition(buildWorkflow({
      transitions: [
        { name: 'Submit', fromStateName: 'Draft', toStateName: 'Review', requiresApproval: false },
        { name: 'Approve', fromStateName: 'Review', toStateName: 'Approved', requiresApproval: true, rejectToStateName: 'Draft' },
      ],
    }));
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining('approvalStrategy')]),
    );
  });

  it('rejects QUORUM strategy with missing quorum value', () => {
    const result = validateWorkflowDefinition(buildWorkflow({
      transitions: [
        { name: 'Submit', fromStateName: 'Draft', toStateName: 'Review', requiresApproval: false },
        {
          name: 'Approve', fromStateName: 'Review', toStateName: 'Approved',
          requiresApproval: true, approvalStrategy: 'QUORUM' as const, rejectToStateName: 'Draft',
        },
      ],
    }));
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining('QUORUM')]),
    );
  });

  it('rejects approval transition without rejectToStateName', () => {
    const result = validateWorkflowDefinition(buildWorkflow({
      transitions: [
        { name: 'Submit', fromStateName: 'Draft', toStateName: 'Review', requiresApproval: false },
        {
          name: 'Approve', fromStateName: 'Review', toStateName: 'Approved',
          requiresApproval: true, approvalStrategy: 'SINGLE' as const,
        },
      ],
    }));
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining('rejectToStateName')]),
    );
  });

  it('rejects rejectToStateName that references non-existent state', () => {
    const result = validateWorkflowDefinition(buildWorkflow({
      transitions: [
        { name: 'Submit', fromStateName: 'Draft', toStateName: 'Review', requiresApproval: false },
        {
          name: 'Approve', fromStateName: 'Review', toStateName: 'Approved',
          requiresApproval: true, approvalStrategy: 'SINGLE' as const,
          rejectToStateName: 'Nonexistent',
        },
      ],
    }));
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining('Nonexistent')]),
    );
  });

  it('accepts valid approval transition with rejectToStateName', () => {
    const result = validateWorkflowDefinition(buildWorkflow({
      states: [
        { name: 'Draft', stateType: 'INITIAL' as const, position: 0 },
        { name: 'Review', stateType: 'INTERMEDIATE' as const, position: 1 },
        { name: 'Approved', stateType: 'TERMINAL' as const, position: 2 },
        { name: 'Rejected', stateType: 'TERMINAL' as const, position: 3 },
      ],
      transitions: [
        { name: 'Submit', fromStateName: 'Draft', toStateName: 'Review', requiresApproval: false },
        {
          name: 'Approve', fromStateName: 'Review', toStateName: 'Approved',
          requiresApproval: true, approvalStrategy: 'SINGLE' as const,
          rejectToStateName: 'Rejected',
        },
      ],
    }));
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });
});
