const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const storage = new Map();
let assessmentPayload;
let recommendationPayload;
let appointmentPayload;
const context = {
  console,
  crypto: { randomUUID: () => "00000000-0000-4000-8000-000000000001" },
  localStorage: {
    getItem: (key) => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key)
  },
  window: {}
};
context.window = context;
context.FinasureSupabase = {
  configured: true,
  client: {
    async rpc(name, args) {
      if (name === "submit_assessment") {
        assessmentPayload = args.p_payload;
        return {
          data: {
            assessment_id: "11111111-1111-4111-8111-111111111111",
            public_access_token: "22222222-2222-4222-8222-222222222222"
          },
          error: null
        };
      }
      if (name === "save_assessment_recommendations") {
        recommendationPayload = args.p_recommendations;
        return { data: true, error: null };
      }
      if (name === "request_appointment") {
        appointmentPayload = args;
        return { data: "33333333-3333-4333-8333-333333333333", error: null };
      }
      throw new Error(`RPC inattendue: ${name}`);
    }
  }
};
vm.createContext(context);
vm.runInContext(
  fs.readFileSync(path.resolve(__dirname, "../supabase/functions/_shared/maturity.js"), "utf8"),
  context
);
for (const file of ["questionnaire-data.js", "storage.js", "calcul.js", "assessment-sync.js"]) {
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, `../js/${file}`), "utf8"), context);
}

(async () => {
  const data = context.FINASURE_ERM_DATA;
  const state = context.FinasureStorage.empty();
  state.answers = Object.fromEntries(data.questions.map((question) => [question.id, 3]));
  state.client = {
    firstName: "Test", lastName: "Finasure", company: "Entreprise Test",
    sector: "Services", workforce: "11 à 49", jobTitle: "Risk manager",
    email: "test@example.com", phone: "", scope: "", consent: true
  };
  state.questionnaireCompleted = true;
  state.completedAt = new Date().toISOString();
  const result = await context.FinasureAssessmentSync.syncAssessment(state, {
    reportRequested: true
  });
  if (!result.synced) throw new Error("Synchronisation de test échouée.");
  if (assessmentPayload.answers.length !== 22) throw new Error("Réponses incomplètes.");
  if (assessmentPayload.dimensions.length !== 11) throw new Error("Dimensions incomplètes.");
  if (recommendationPayload.length !== 11) throw new Error("Recommandations incomplètes.");
  if (recommendationPayload.filter((item) => item.is_strength).length !== 3) throw new Error("Forces incorrectes.");
  if (recommendationPayload.filter((item) => item.is_priority).length !== 3) throw new Error("Priorités incorrectes.");

  const calculated = context.FinasureCalcul.calculate(data, state.answers);
  const fallbackState = context.FinasureStorage.empty();
  fallbackState.answers = { ...state.answers };
  fallbackState.client = { ...state.client };
  fallbackState.questionnaireCompleted = true;
  fallbackState.completedAt = new Date().toISOString();
  fallbackState.results = {
    globalScore: calculated.globalScore,
    percentage: calculated.percentage,
    globalLevel: calculated.globalLevel,
    dimensionScores: Object.fromEntries(calculated.dimensions.map((item) => [item.id, item.score])),
    strengths: calculated.strengths.map((item) => item.id),
    priorities: calculated.priorities.map((item) => item.id)
  };
  delete context.FinasureCalcul;
  assessmentPayload = null;
  const fallbackResult = await context.FinasureAssessmentSync.syncAssessment(fallbackState, {
    reportRequested: true
  });
  if (!fallbackResult.synced) throw new Error("Synchronisation sans moteur de calcul échouée.");
  if (assessmentPayload.dimensions.some((item) => item.score < 1 || item.score > 5)) {
    throw new Error("Un score de dimension hors limites a été transmis à Supabase.");
  }
  const appointmentResult = await context.FinasureAssessmentSync.syncAppointment(fallbackState, {
    date: "2026-11-20",
    time: "10:00",
    reason: "Test rendez-vous"
  });
  if (!appointmentResult.synced || appointmentPayload.p_date !== "2026-11-20") {
    throw new Error("Synchronisation du rendez-vous échouée.");
  }

  const edge = fs.readFileSync(
    path.resolve(__dirname, "../supabase/functions/send-erm-report/index.ts"),
    "utf8"
  );
  for (const required of [
    "auth.getUser", "respondent.auth_user_id !== userData.user.id",
    'report.status === "sent" && !body.resend',
    '"Idempotency-Key"', '"assessment_access_denied"'
  ]) {
    if (!edge.includes(required)) throw new Error(`Contrôle backend absent: ${required}`);
  }
  console.log("Contrat rapport validé : données réelles, ownership et idempotence.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
