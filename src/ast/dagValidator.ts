export interface TaskItem {
  id: string;
  title: string;
  componentId: string;
  reqIds: string[];
  testCaseIds?: string[];
  dependsOn: string[];
  files: string[];
  status: "pending" | "in_progress" | "completed" | "failed";
}

export interface TasksArtifact {
  schemaVersion: "1.0";
  tasks: TaskItem[];
}

export interface DagValidationResult {
  valid: boolean;
  errors: string[];
  topologicalOrder: string[];
}

export function validateTasksDag(
  tasksArtifact: TasksArtifact,
  maxFilesPerTask = 6
): DagValidationResult {
  const errors: string[] = [];
  const taskById = new Map<string, TaskItem>();

  for (const task of tasksArtifact.tasks) {
    if (taskById.has(task.id)) {
      errors.push(`Duplicate task ID '${task.id}'`);
      continue;
    }
    taskById.set(task.id, task);
    if (task.files.length > maxFilesPerTask) {
      errors.push(
        `Task '${task.id}' touches ${task.files.length} files (max allowed is ${maxFilesPerTask})`
      );
    }
  }

  for (const task of taskById.values()) {
    for (const dep of task.dependsOn) {
      if (dep === task.id) {
        errors.push(`Task '${task.id}' cannot depend on itself`);
      } else if (!taskById.has(dep)) {
        errors.push(`Task '${task.id}' depends on unknown task '${dep}'`);
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, topologicalOrder: [] };
  }

  // 0 = unvisited, 1 = visiting, 2 = visited
  const color = new Map<string, 0 | 1 | 2>();
  const order: string[] = [];

  function dfs(id: string, stack: string[]): boolean {
    color.set(id, 1);
    const task = taskById.get(id)!;
    for (const dep of task.dependsOn) {
      const depState = color.get(dep) ?? 0;
      if (depState === 1) {
        const cycleStart = stack.indexOf(dep);
        const cyclePath = [...stack.slice(cycleStart), id, dep].join(" -> ");
        errors.push(`Cycle detected in tasks DAG: ${cyclePath}`);
        return false;
      }
      if (depState === 0 && !dfs(dep, [...stack, id])) {
        return false;
      }
    }
    color.set(id, 2);
    order.push(id);
    return true;
  }

  for (const id of taskById.keys()) {
    if ((color.get(id) ?? 0) === 0) {
      if (!dfs(id, [])) {
        return { valid: false, errors, topologicalOrder: [] };
      }
    }
  }

  return {
    valid: true,
    errors: [],
    topologicalOrder: order
  };
}

export interface DbColumn {
  name: string;
  type: string;
  nullable: boolean;
  references?: string;
}

export interface DbTable {
  name: string;
  primaryKey: string;
  columns: DbColumn[];
  indexes: string[];
  reqIds: string[];
}

export interface DbMigration {
  id: string;
  description: string;
  sql: string;
  destructive: boolean;
}

export interface DbDesignArtifact {
  schemaVersion: "1.0";
  dialect: "postgresql" | "sqlite" | "mysql" | "none";
  tables: DbTable[];
  migrations: DbMigration[];
}

export function validateDbDesign(dbDesign: DbDesignArtifact): string[] {
  const errors: string[] = [];
  const tableMap = new Map<string, Map<string, DbColumn>>();

  for (const table of dbDesign.tables) {
    if (tableMap.has(table.name)) {
      errors.push(`Duplicate database table '${table.name}'`);
      continue;
    }
    const colMap = new Map<string, DbColumn>();
    for (const col of table.columns) {
      if (colMap.has(col.name)) {
        errors.push(`Duplicate column '${table.name}.${col.name}'`);
        continue;
      }
      colMap.set(col.name, col);
    }
    const pkCol = colMap.get(table.primaryKey);
    if (!pkCol) {
      errors.push(`Table '${table.name}' primaryKey '${table.primaryKey}' is missing from columns`);
    } else if (pkCol.nullable) {
      errors.push(`Table '${table.name}' primaryKey '${table.primaryKey}' cannot be nullable`);
    }
    tableMap.set(table.name, colMap);
  }

  for (const table of dbDesign.tables) {
    for (const col of table.columns) {
      if (!col.references) {
        continue;
      }
      const parts = col.references.split(".");
      const refTable = parts[0];
      const refCol = parts[1];
      if (parts.length !== 2 || !refTable || !refCol) {
        errors.push(
          `Column '${table.name}.${col.name}' has invalid foreign key reference '${col.references}' (expected 'table.column')`
        );
        continue;
      }
      const targetCols = tableMap.get(refTable);
      if (!targetCols || !targetCols.has(refCol)) {
        errors.push(
          `Column '${table.name}.${col.name}' references unknown target '${col.references}'`
        );
      }
    }
  }

  return errors;
}
