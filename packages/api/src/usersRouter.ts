import { Router } from "express";
import {
  signup,
  login,
  profile,
  linkSession,
  getUserReports,
} from "./users";

const usersRouter = Router();

usersRouter.post("/signup", signup);
usersRouter.post("/login", login);
usersRouter.get("/profile", profile);
usersRouter.post("/link-session", linkSession);
usersRouter.get("/reports", getUserReports);

export default usersRouter;
