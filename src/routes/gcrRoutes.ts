import { Router } from "express";
import { evaluateGcrController } from "../controllers/gcrController";

const router = Router();

router.post("/evaluate", evaluateGcrController);

export default router;
