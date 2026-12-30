import {
  OTHER_SITE_LABEL,
  WORK_PLACE_LABELS,
  activityTracksAssembliesOnProject,
  assemblyRemainingForActivity,
  availableWorkPlaces,
  isProjectOfferedAt,
} from '@fabxpert/shared';
import type {
  ActivityDto,
  LeaveRequestDto,
  MeResponse,
  ProjectAssemblyDto,
  ProjectOptionDto,
  TimesheetDto,
  WorkPlace,
} from '@fabxpert/shared';
import { useCallback, useRef, useState } from 'react';
import { ActivitySelect } from './ActivitySelect';
import { AppHeader } from './AppHeader';
import { AssemblyQuantities } from './AssemblyQuantities';
import { AssemblySelect } from './AssemblySelect';
import { ContextSubHeader } from './ContextSubHeader';
import { InternalProjectSelect } from './InternalProjectSelect';
import { LeaveRequestForm } from './LeaveRequestForm';
import { MyLeaveRequests } from './MyLeaveRequests';
import { MyTimesheets } from './MyTimesheets';
import { ProjectSelect } from './ProjectSelect';
import { TimeEntry, type TimeEntryDraft } from './TimeEntry';
import { TimesheetEdit } from './TimesheetEdit';
import { NotificationBanner } from '../notifications/NotificationBanner';
import { NotificationPermissionPrompt } from '../notifications/NotificationPermissionPrompt';
import { useNotificationsContext } from '../notifications/NotificationsContext';
import { PollBanner } from '../polls/PollBanner';
import { useMobileLookupCache } from '../context/MobileLookupCacheContext';
import { useProjectAssemblies } from '../hooks/useProjectAssemblies';
import type { FlowStep } from '../types/flow';
import { countWithNoun, type AssemblySelection } from '../utils/assemblyUtils';
import { readStoredWorkPlace, storeWorkPlace } from '../utils/workPlace';

interface TimesheetFlowProps {
  user: MeResponse;
  onLogout: () => void;
}

export function TimesheetFlow({ user, onLogout }: TimesheetFlowProps) {
  const [step, setStep] = useState<FlowStep>('selectProject');
  const [selectedProject, setSelectedProject] = useState<ProjectOptionDto | null>(null);
  const [selectedActivity, setSelectedActivity] = useState<ActivityDto | null>(null);
  const { activities, projects } = useMobileLookupCache();
  /** Where hours outside any job go. With several, the worker says which one. */
  const noProjectOptions = projects.filter((project) => isProjectOfferedAt(project, 'noProject'));
  const onlyNoProjectOption = noProjectOptions.length === 1 ? noProjectOptions[0] : null;
  const workPlaces = availableWorkPlaces(activities, noProjectOptions.length > 0);
  const [chosenWorkPlace, setChosenWorkPlace] = useState<WorkPlace>(readStoredWorkPlace);
  // A remembered place that is no longer on offer falls back to the workshop.
  const workPlace = workPlaces.includes(chosenWorkPlace) ? chosenWorkPlace : 'workshop';
  const [assemblySelection, setAssemblySelection] = useState<AssemblySelection[]>([]);
  /** Last piece count per assembly id, so picking one again brings its count back. */
  const lastQuantities = useRef(new Map<string, number>());
  /** False once the picker reports the project has no assembly list at all. */
  const [projectHasAssemblyList, setProjectHasAssemblyList] = useState(true);
  const [editingTimesheet, setEditingTimesheet] = useState<TimesheetDto | null>(null);
  const [editingLeaveRequest, setEditingLeaveRequest] = useState<LeaveRequestDto | null>(null);
  const [leaveListRefreshToken, setLeaveListRefreshToken] = useState(0);
  const { refresh: refreshNotifications } = useNotificationsContext();
  // Only the workshop has an assembly step, so only there is the list worth fetching.
  const projectAssemblies = useProjectAssemblies(
    workPlace === 'workshop' ? (selectedProject?.id ?? null) : null,
  );
  /** Date, hours and notes of the pontaj being added; a ref, nothing renders from it. */
  const timeEntryDraft = useRef<TimeEntryDraft | null>(null);
  const handleTimeEntryDraftChange = useCallback((draft: TimeEntryDraft) => {
    timeEntryDraft.current = draft;
  }, []);

  const resetToProjectSelect = useCallback(() => {
    setStep('selectProject');
    setSelectedProject(null);
    setSelectedActivity(null);
    setAssemblySelection([]);
    setProjectHasAssemblyList(true);
    setEditingTimesheet(null);
    setEditingLeaveRequest(null);
    lastQuantities.current.clear();
    timeEntryDraft.current = null;
  }, []);

  /** The server clears the pontaj reminder on create — pick that up right away. */
  const handleTimesheetSaved = useCallback(() => {
    resetToProjectSelect();
    void refreshNotifications();
  }, [resetToProjectSelect, refreshNotifications]);

  const handleWordmarkPress = useCallback(() => {
    if (step === 'selectProject') {
      return;
    }
    resetToProjectSelect();
  }, [step, resetToProjectSelect]);

  function handleWorkPlaceChange(place: WorkPlace) {
    setChosenWorkPlace(place);
    storeWorkPlace(place);
  }

  /** "Fără proiect" with one internal project: no project step, the hours go there. */
  function handleActivityChosenWithoutProject(activity: ActivityDto) {
    if (!onlyNoProjectOption) {
      return;
    }
    setSelectedProject(onlyNoProjectOption);
    setSelectedActivity(activity);
    setAssemblySelection([]);
    setProjectHasAssemblyList(false);
    lastQuantities.current.clear();
    timeEntryDraft.current = null;
    setStep('timeEntry');
  }

  /** "Alt șantier": the hours go on an internal project, asked for when there are several. */
  function handleOtherSiteChosen() {
    if (onlyNoProjectOption) {
      handleProjectChosen(onlyNoProjectOption);
      return;
    }
    setStep('selectInternalProject');
  }

  function handleProjectChosen(project: ProjectOptionDto) {
    setSelectedProject(project);
    setSelectedActivity(null);
    setAssemblySelection([]);
    setProjectHasAssemblyList(true);
    setStep('selectActivity');
  }

  /**
   * Whether this activity asks for assemblies here — a project can switch the
   * step off for itself. Cached project lists from before the field read as none.
   */
  function asksForAssemblies(activity: ActivityDto): boolean {
    // Assemblies are picked in the workshop only.
    if (workPlace !== 'workshop') {
      return false;
    }
    return activityTracksAssembliesOnProject(activity, selectedProject?.untrackedActivityIds ?? []);
  }

  /**
   * Activities that track assemblies ask what was worked on before the time.
   * A project whose list is already known to be empty skips straight to the
   * time screen, so the picker never flashes on its way past.
   */
  function handleActivityChosen(activity: ActivityDto) {
    setSelectedActivity(activity);
    setAssemblySelection([]);
    lastQuantities.current.clear();
    timeEntryDraft.current = null;

    // A list that failed to load is not an empty one: the picker shows the
    // error and a retry, where skipping it would save the pontaj without pieces.
    const hasList =
      !projectAssemblies.isLoaded ||
      projectAssemblies.error !== null ||
      projectAssemblies.assemblies.length > 0;
    setProjectHasAssemblyList(hasList);
    setStep(asksForAssemblies(activity) && hasList ? 'selectAssemblies' : 'timeEntry');
  }

  function handleBackFromActivity() {
    setSelectedProject(null);
    setSelectedActivity(null);
    setStep(isOtherSite && !onlyNoProjectOption ? 'selectInternalProject' : 'selectProject');
  }

  function handleToggleAssembly(assembly: ProjectAssemblyDto) {
    const capacity = selectedActivity
      ? assemblyRemainingForActivity(assembly, selectedActivity.id)
      : 1;
    // Never back to zero: picking an assembly means at least one piece.
    const quantity = Math.max(
      1,
      Math.min(lastQuantities.current.get(assembly.id) ?? 1, capacity),
    );

    setAssemblySelection((current) =>
      current.some((entry) => entry.assembly.id === assembly.id)
        ? current.filter((entry) => entry.assembly.id !== assembly.id)
        : [...current, { assembly, quantity }],
    );
  }

  /** Never more pieces than the list still has open for this activity. */
  function handleChangeAssemblyQuantity(assemblyId: string, quantity: number) {
    lastQuantities.current.set(assemblyId, quantity);
    setAssemblySelection((current) =>
      current.map((entry) => {
        if (entry.assembly.id !== assemblyId || !selectedActivity) {
          return entry;
        }

        const capacity = assemblyRemainingForActivity(entry.assembly, selectedActivity.id);

        return { ...entry, quantity: Math.min(Math.max(0, quantity), capacity) };
      }),
    );
  }

  /** Dropping the last card leaves nothing to count — back to the list. */
  function handleRemoveAssembly(assemblyId: string) {
    const remaining = assemblySelection.filter((entry) => entry.assembly.id !== assemblyId);
    setAssemblySelection(remaining);

    if (remaining.length === 0) {
      setStep('selectAssemblies');
    }
  }

  function handleSkipAssemblies() {
    setAssemblySelection([]);
    setStep('timeEntry');
  }

  /**
   * Nothing to pick from — the project never got a list. The flow stays what it
   * was before assemblies existed: project, activity, time.
   */
  const handleEmptyAssemblyList = useCallback(() => {
    setProjectHasAssemblyList(false);
    setStep('timeEntry');
  }, []);

  function handleBackFromAssemblies() {
    setSelectedActivity(null);
    setAssemblySelection([]);
    setStep('selectActivity');
  }

  function handleBackFromQuantities() {
    setStep('selectAssemblies');
  }

  function handleBackFromTimeEntry() {
    if (selectedActivity && asksForAssemblies(selectedActivity) && projectHasAssemblyList) {
      setStep(assemblySelection.length > 0 ? 'assemblyQuantities' : 'selectAssemblies');
      return;
    }

    // With one internal project the activity was picked on the home screen.
    if (workPlace === 'noProject' && onlyNoProjectOption) {
      resetToProjectSelect();
      return;
    }

    setSelectedActivity(null);
    setStep('selectActivity');
  }

  function handleOpenMyTimesheets() {
    setEditingTimesheet(null);
    setStep('myTimesheets');
  }

  function handleBackFromMyTimesheets() {
    resetToProjectSelect();
  }

  function handleEditEntry(entry: TimesheetDto) {
    setEditingTimesheet(entry);
    setStep('editTimesheet');
  }

  function handleBackFromEdit() {
    setEditingTimesheet(null);
    setStep('myTimesheets');
  }

  function handleOpenLeave() {
    setEditingLeaveRequest(null);
    setStep('myLeaveRequests');
  }

  function handleBackFromLeave() {
    resetToProjectSelect();
  }

  function handleOpenCreateLeave() {
    setEditingLeaveRequest(null);
    setStep('leaveRequestForm');
  }

  function handleEditLeave(request: LeaveRequestDto) {
    setEditingLeaveRequest(request);
    setStep('leaveRequestForm');
  }

  function handleBackFromLeaveForm() {
    setEditingLeaveRequest(null);
    setStep('myLeaveRequests');
  }

  function handleLeaveFormSaved() {
    setLeaveListRefreshToken((token) => token + 1);
    setEditingLeaveRequest(null);
    setStep('myLeaveRequests');
  }

  const showFlowSubHeader =
    step === 'selectActivity' ||
    step === 'selectAssemblies' ||
    step === 'assemblyQuantities' ||
    step === 'timeEntry' ||
    step === 'editTimesheet';

  /** On site, at a place that is no project in the list. */
  const isOtherSite =
    workPlace === 'site' &&
    selectedProject?.isInternal === true &&
    selectedProject.isOnSite !== true;

  const editProject =
    step === 'editTimesheet' && editingTimesheet ? editingTimesheet.project : null;

  /** The activity line under the project, with the picked marks counted on it. */
  const flowActivityLabel =
    !selectedActivity || step === 'selectActivity'
      ? undefined
      : step === 'assemblyQuantities' && assemblySelection.length > 0
        ? `${selectedActivity.name} · ${countWithNoun(
            assemblySelection.length,
            'ansamblu',
            'ansamble',
          )}`
        : selectedActivity.name;

  function handleFlowBack() {
    if (step === 'selectActivity') {
      handleBackFromActivity();
    } else if (step === 'selectAssemblies') {
      handleBackFromAssemblies();
    } else if (step === 'assemblyQuantities') {
      handleBackFromQuantities();
    } else if (step === 'timeEntry') {
      handleBackFromTimeEntry();
    }
  }

  return (
    <div className="timesheet-app">
      <AppHeader
        user={user}
        onLogout={onLogout}
        onWordmarkPress={handleWordmarkPress}
        onOpenLeave={handleOpenLeave}
        screenTitle={
          step === 'myTimesheets'
            ? 'Pontajele mele'
            : step === 'myLeaveRequests'
              ? 'Concediile mele'
              : step === 'leaveRequestForm'
                ? editingLeaveRequest
                  ? 'Editează cererea'
                  : 'Cerere nouă'
                : undefined
        }
        onScreenBack={
          step === 'myTimesheets'
            ? handleBackFromMyTimesheets
            : step === 'myLeaveRequests'
              ? handleBackFromLeave
              : step === 'leaveRequestForm'
                ? handleBackFromLeaveForm
                : undefined
        }
      />

      {showFlowSubHeader && step === 'editTimesheet' && editProject ? (
        <ContextSubHeader
          projectCode={editProject.code}
          companyName={editProject.company.name}
          projectColor={editProject.color}
          activityName={editingTimesheet?.activity?.name}
          showBack
          onBack={handleBackFromEdit}
        />
      ) : null}

      {showFlowSubHeader && step !== 'editTimesheet' && selectedProject ? (
        <ContextSubHeader
          projectCode={
            workPlace === 'noProject'
              ? WORK_PLACE_LABELS.noProject
              : isOtherSite
                ? OTHER_SITE_LABEL
                : workPlace === 'site'
                  ? `${selectedProject.isInternal ? selectedProject.name : selectedProject.code} · ${WORK_PLACE_LABELS.site}`
                  : selectedProject.code
          }
          companyName={
            workPlace === 'noProject'
              ? selectedProject.name
              : isOtherSite
                ? onlyNoProjectOption
                  ? WORK_PLACE_LABELS.site
                  : selectedProject.name
                : selectedProject.company.name
          }
          projectColor={selectedProject.color}
          activityName={flowActivityLabel}
          showBack
          onBack={handleFlowBack}
        />
      ) : null}

      {step === 'selectInternalProject' ? (
        <ContextSubHeader
          projectCode={OTHER_SITE_LABEL}
          companyName={WORK_PLACE_LABELS.site}
          projectColor={null}
          showBack
          onBack={resetToProjectSelect}
        />
      ) : null}

      <main className="timesheet-main">
        <NotificationBanner pollBannerVisible={step === 'selectProject'} />

        {step === 'selectProject' ? <PollBanner /> : null}

        {step === 'selectProject' ? (
          <ProjectSelect
            user={user}
            places={workPlaces}
            place={workPlace}
            onPlaceChange={handleWorkPlaceChange}
            onChoose={handleProjectChosen}
            onChooseActivityWithoutProject={handleActivityChosenWithoutProject}
            internalProjects={noProjectOptions}
            onChooseOtherSite={noProjectOptions.length > 0 ? handleOtherSiteChosen : undefined}
            onOpenMyTimesheets={handleOpenMyTimesheets}
          />
        ) : null}

        {step === 'selectInternalProject' ? (
          <InternalProjectSelect projects={noProjectOptions} onChoose={handleProjectChosen} />
        ) : null}

        {step === 'selectActivity' && selectedProject ? (
          <ActivitySelect
            untrackedActivityIds={selectedProject?.untrackedActivityIds ?? []}
            place={workPlace}
            onChoose={handleActivityChosen}
          />
        ) : null}

        {step === 'selectAssemblies' && selectedProject && selectedActivity ? (
          <AssemblySelect
            activity={selectedActivity}
            assemblies={projectAssemblies.assemblies}
            isLoading={projectAssemblies.isLoading}
            error={projectAssemblies.error}
            onRetry={projectAssemblies.reload}
            selection={assemblySelection}
            onToggle={handleToggleAssembly}
            onChangeQuantity={handleChangeAssemblyQuantity}
            onSkip={handleSkipAssemblies}
            onEmptyList={handleEmptyAssemblyList}
            onContinue={() => setStep('assemblyQuantities')}
          />
        ) : null}

        {step === 'assemblyQuantities' && selectedActivity ? (
          <AssemblyQuantities
            activity={selectedActivity}
            selection={assemblySelection}
            onChangeQuantity={handleChangeAssemblyQuantity}
            onRemove={handleRemoveAssembly}
            onAddMore={() => setStep('selectAssemblies')}
            onContinue={() => setStep('timeEntry')}
          />
        ) : null}

        {step === 'timeEntry' && selectedProject && selectedActivity ? (
          <TimeEntry
            project={selectedProject}
            activity={selectedActivity}
            assemblies={assemblySelection}
            // Nothing else says which site it was, and the admin needs it to
            // move the hours to the right project later.
            notesPlaceholder={isOtherSite ? 'Unde ai fost?' : undefined}
            draft={timeEntryDraft.current}
            onDraftChange={handleTimeEntryDraftChange}
            onEditAssemblies={() => setStep('assemblyQuantities')}
            onSaved={handleTimesheetSaved}
          />
        ) : null}

        {step === 'myTimesheets' ? (
          <MyTimesheets onEditEntry={handleEditEntry} />
        ) : null}

        {step === 'editTimesheet' && editingTimesheet ? (
          <TimesheetEdit
            timesheet={editingTimesheet}
            onSaved={handleBackFromEdit}
            onCancel={handleBackFromEdit}
          />
        ) : null}

        {step === 'myLeaveRequests' ? (
          <MyLeaveRequests
            refreshToken={leaveListRefreshToken}
            onCreateNew={handleOpenCreateLeave}
            onEditRequest={handleEditLeave}
          />
        ) : null}

        {step === 'leaveRequestForm' ? (
          <LeaveRequestForm
            editingRequest={editingLeaveRequest}
            onSaved={handleLeaveFormSaved}
            onCancel={handleBackFromLeaveForm}
          />
        ) : null}
      </main>

      <NotificationPermissionPrompt />
    </div>
  );
}
