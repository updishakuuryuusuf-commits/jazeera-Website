import Joi from "joi";

export const loginBodySchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().min(1).max(4096).required(),
});

export const registerUserBodySchema = Joi.object({
  full_name: Joi.string().trim().min(1).max(200).required(),
  email: Joi.string().email().required(),
  password: Joi.string().min(8).max(200).required(),
  role: Joi.string()
    .valid("STUDENT", "TEACHER", "DEAN", "FACULTY_ADMIN")
    .required(),
  number: Joi.string().trim().min(1).max(64).optional(),
  departmentCode: Joi.string().trim().max(32).when("role", {
    is: Joi.valid("STUDENT", "TEACHER", "DEAN", "FACULTY_ADMIN"),
    then: Joi.required(),
    otherwise: Joi.optional(),
  }),
  programId: Joi.number().integer().positive().when("role", {
    is: "STUDENT",
    then: Joi.required(),
    otherwise: Joi.optional(),
  }),
  specialty: Joi.string().trim().max(200).optional(),
  batchSectionId: Joi.number().integer().positive().when("role", {
    is: "STUDENT",
    then: Joi.required(),
    otherwise: Joi.optional(),
  }),
  academicYearId: Joi.number().integer().positive().when("role", {
    is: "STUDENT",
    then: Joi.required(),
    otherwise: Joi.optional(),
  }),
  semesterId: Joi.number().integer().positive().when("role", {
    is: "STUDENT",
    then: Joi.required(),
    otherwise: Joi.optional(),
  }),
  courseIds: Joi.array().items(Joi.number().integer().positive()).optional(),
});
