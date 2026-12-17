// Output projection: the single chokepoint that decides what a caller can ever
// see. Each function builds a fresh object from an explicit allowlist, so
// fields like internal_note, phone, email, parent_ids or logged_by can never
// leak by accident -- even if a dataset row grows new fields later.

export const projectStudent = (s) => ({
  student_id: s.student_id,
  name: s.name,
  grade: s.grade,
  coach_id: s.coach_id,
  status: s.status,
});

export const projectSession = (s) => ({
  session_id: s.session_id,
  student_id: s.student_id,
  type: s.type,
  mentor_name: s.mentor_name,
  start: s.start,
  duration_min: s.duration_min,
  status: s.status,
  summary: s.summary_for_family ? s.summary_for_family : null,
});

export const projectRoadmap = (r) => ({
  student_id: r.student_id,
  updated_at: r.updated_at,
  goals: (r.goals ?? []).map((g) => ({
    goal_id: g.goal_id,
    title: g.title,
    milestones: (g.milestones ?? []).map((m) => ({
      milestone_id: m.milestone_id,
      title: m.title,
      status: m.status,
      due_date: m.due_date,
    })),
  })),
});

export const projectProgress = (l) => ({
  log_id: l.log_id,
  student_id: l.student_id,
  date: l.parsedDate ?? l.date,
  text: l.text,
});

export const projectFaq = (f) => ({
  faq_id: f.faq_id,
  question: f.question,
  answer: f.answer,
  updated_at: f.updated_at,
});
