const express = require("express");
const axios = require("axios");

const app = express();
app.use(express.json());

const BASE_URL = "https://assessment.ksensetech.com/api";
const API_KEY = "ak_6a35dfbe5bee1aaebc9de18fc4f451a589cc26ae14bf2f99";

const axiosClient = axios.create({
  baseURL: BASE_URL,
  headers: {
    "x-api-key": API_KEY,
  },
  timeout: 5000,
});

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
  

/* ---------------------------------------------------
   Utility: Retry wrapper (handles 429 / 5xx)
--------------------------------------------------- */
async function withRetry(fn, retries = 5) {
    try {
      return await fn();
    } catch (err) {
      const status = err.response?.status;
  
      if (retries <= 0) throw err;
  
      if (status === 429) {
        console.warn("⚠️ 429 Too Many Requests — backing off...");
        await sleep(2000); // hard backoff
      } else {
        await sleep(800); // normal retry delay
      }
  
      return withRetry(fn, retries - 1);
    }
  }
  

/* ---------------------------------------------------
   Risk Calculations
--------------------------------------------------- */

function calculateBPRisk(bp) {
  if (!bp || typeof bp !== "string") return { score: 0, invalid: true };

  const [sys, dia] = bp.split("/").map(v => Number(v));
  if (isNaN(sys) || isNaN(dia)) return { score: 0, invalid: true };

  if (sys >= 140 || dia >= 90) return { score: 4 };
  if (sys >= 130 || dia >= 80) return { score: 3 };
  if (sys >= 120 && dia < 80) return { score: 2 };
  if (sys < 120 && dia < 80) return { score: 1 };

  return { score: 0, invalid: true };
}

function calculateTempRisk(temp) {
  if (temp === null || temp === undefined || isNaN(Number(temp))) {
    return { score: 0, invalid: true };
  }

  if (temp >= 101) return { score: 2 };
  if (temp >= 99.6) return { score: 1 };
  return { score: 0 };
}

function calculateAgeRisk(age) {
  if (age === null || age === undefined || isNaN(Number(age))) {
    return { score: 0, invalid: true };
  }

  if (age > 65) return { score: 2 };
  return { score: 1 };
}

/* ---------------------------------------------------
   Fetch All Patients by pagination
--------------------------------------------------- */

async function fetchAllPatients() {
    let page = 1;
    let patients = [];
    let hasNext = true;
  
    while (hasNext) {
      console.log(`Fetching page ${page}`);
  
      const res = await withRetry(() =>
        axiosClient.get(`/patients?page=${page}&limit=5`)
      );
  
      patients.push(...res.data.data);
      hasNext = res.data.pagination.hasNext;
      page++;
  
      // HARD THROTTLE to prevent 429
      await sleep(1200);
    }
  
    return patients;
  }
  

/* ---------------------------------------------------
   Core Function to Assess Risk Score of patients
--------------------------------------------------- */

async function assessPatients() {
  const patients = await fetchAllPatients();

  const highRisk = [];
  const fever = [];
  const dataIssues = [];

  for (const p of patients) {
    const bp = calculateBPRisk(p.blood_pressure);
    const temp = calculateTempRisk(p.temperature);
    const age = calculateAgeRisk(p.age);

    const totalRisk = bp.score + temp.score + age.score;

    if (totalRisk >= 4) highRisk.push(p.patient_id);
    if (p.temperature >= 99.6) fever.push(p.patient_id);
    if (bp.invalid || temp.invalid || age.invalid) {
      dataIssues.push(p.patient_id);
    }
  }

  return {
    high_risk_patients: highRisk,
    fever_patients: fever,
    data_quality_issues: dataIssues,
  };
}

/* ---------------------------------------------------
   Submit Results to check the score 
--------------------------------------------------- */

async function submitAssessment(results) {
  const res = await withRetry(() =>
    axiosClient.post("/submit-assessment", results, {
      headers: { "Content-Type": "application/json" },
    })
  );

  return res.data;
}

/* ---------------------------------------------------
   API Endpoint to run the assesment
--------------------------------------------------- */

app.post("/run-assessment", async (req, res) => {
    try {
      const results = await assessPatients();
  
      // Avoid submit burst
      await sleep(1500);
  
      const submission = await submitAssessment(results);
      res.json(submission);
    } catch (err) {
      console.error(err.response?.data || err.message);
      res.status(500).json({ error: "Assessment failed" });
    }
  });
  

app.listen(3000, () =>
  console.log("Patient Risk API running... Port 3000")
);
