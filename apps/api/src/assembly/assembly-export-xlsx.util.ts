import ExcelJS from 'exceljs';
import {
  assemblyDoneForActivity,
  assemblyTrackedActivities,
  isAssemblyComplete,
} from '@fabxpert/shared/assemblyProgress';
import type { ProjectAssemblyDto } from '@fabxpert/shared/dto/assembly.dto';

const DONE_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFD9EAD3' },
};

/** ASCII only: the name goes into a Content-Disposition header as is. */
export function buildAssemblyExportFilename(projectCode: string): string {
  const safeCode = projectCode.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return `ansamble_${safeCode || 'proiect'}.xlsx`;
}

/**
 * The list as the screen shows it — same columns, one per tracked activity —
 * plus "Finalizat", ticked for marks done on every tracked activity. Activities
 * in `excludedActivityIds` get no column and do not decide "Finalizat".
 */
export async function buildAssemblyExportXlsx(
  assemblies: ProjectAssemblyDto[],
  excludedActivityIds: ReadonlySet<string>,
): Promise<Buffer> {
  const activities = assemblyTrackedActivities(assemblies, excludedActivityIds);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Ansamble');

  sheet.columns = [
    { header: 'Nr. crt.', key: 'index', width: 9 },
    { header: 'Ansamblu', key: 'name', width: 22 },
    { header: 'Nr. bucăți', key: 'quantity', width: 12 },
    { header: 'Profil', key: 'profile', width: 18 },
    { header: 'Lungime (mm)', key: 'length', width: 14 },
    { header: 'Greutate (kg/buc.)', key: 'weightPerPiece', width: 18 },
    ...activities.map((activity) => ({
      header: activity.name,
      key: `activity:${activity.id}`,
      width: Math.max(12, activity.name.length + 2),
    })),
    { header: 'Finalizat', key: 'complete', width: 11 },
  ];

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true };
  headerRow.alignment = { vertical: 'middle' };
  sheet.views = [{ state: 'frozen', ySplit: 1, activeCell: 'A2' }];

  const completeColumn = sheet.columns.length;

  assemblies.forEach((assembly, index) => {
    const complete = isAssemblyComplete(assembly, activities);
    const row = sheet.addRow({
      index: index + 1,
      name: assembly.name,
      quantity: assembly.quantity,
      profile: assembly.profile ?? '',
      length: assembly.length,
      weightPerPiece: assembly.weightPerPiece,
      ...Object.fromEntries(
        activities.map((activity) => [
          `activity:${activity.id}`,
          assemblyDoneForActivity(assembly, activity.id),
        ]),
      ),
      complete: complete ? 'DA' : '',
    });

        row.getCell('weightPerPiece').numFmt = '0.00';
    const completeCell = row.getCell(completeColumn);
    completeCell.alignment = { horizontal: 'center' };
    if (complete) {
      completeCell.font = { bold: true };
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = DONE_FILL;
      });
    }
  });

  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: completeColumn },
  };

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
