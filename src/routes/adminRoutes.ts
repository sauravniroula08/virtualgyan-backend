import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import type { ResultSetHeader, RowDataPacket } from 'mysql2'
import { pool } from '../config/db.js'
import { requireAuth, requireRole } from '../middleware/authMiddleware.js'

interface CountRow extends RowDataPacket {
  total: number
}

interface StudentRecord extends RowDataPacket {
  id: string
  name: string
  email: string
  className: string
  academicYear: string
  roll: string
  guardian: string
  guardianPhone: string | null
  status: 'Active' | 'Inactive'
  enrolledDate: string | null
  dob: string | null
  gender: string
  address: string | null
  attendance: string
}

const studentSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(150),
  password: z.string().min(12).max(72),
  registration_no: z.string().trim().min(1).max(50),
  className: z.string().trim().min(1).max(120),
  academicYear: z.string().trim().min(1).max(20),
  roll: z.string().trim().min(1).max(30),
  guardian: z.string().trim().min(1).max(120),
  guardianPhone: z.string().trim().max(20),
  dob: z.string().date(),
  gender: z.enum(['Male', 'Female', 'Other']),
  address: z.string().trim().max(255).default(''),
})

const studentUpdateSchema = studentSchema.omit({ password: true, registration_no: true })

const router = Router()
router.use(requireAuth, requireRole('admin'))

router.get('/dashboard', async (_req, res) => {
  const [studentCountRows, teacherCountRows, classCountRows, subjectCountRows, enrolmentRows, examRows, studentRows, noticeRows] = await Promise.all([
    pool.query<CountRow[]>('SELECT COUNT(*) AS total FROM students'),
    pool.query<CountRow[]>('SELECT COUNT(*) AS total FROM teachers'),
    pool.query<CountRow[]>('SELECT COUNT(*) AS total FROM classes'),
    pool.query<CountRow[]>('SELECT COUNT(*) AS total FROM subjects'),
    pool.query<Array<RowDataPacket & { grade: string; enrolled: number }>>(
      `SELECT CONCAT(c.class_name, ' - ', c.section) AS grade, COUNT(s.student_id) AS enrolled
       FROM classes c LEFT JOIN students s ON s.class_id = c.class_id
       GROUP BY c.class_id, c.class_name, c.section ORDER BY c.class_name, c.section`,
    ),
    pool.query<Array<RowDataPacket & { name: string; detail: string; status: string }>>(
      `SELECT exam_name AS name,
              CONCAT('Starts ', DATE_FORMAT(start_date, '%b %d, %Y')) AS detail,
              IF(is_published = 1, 'Published', 'Draft') AS status
       FROM exams WHERE end_date >= CURRENT_DATE
       ORDER BY start_date LIMIT 5`,
    ),
    pool.query<StudentRecord[]>(
      `${studentSelect}
       ORDER BY s.enrollment_date DESC, s.student_id DESC LIMIT 5`,
    ),
    pool.query<Array<RowDataPacket & { title: string; detail: string }>>(
      `SELECT title, content AS detail FROM notices ORDER BY created_at DESC LIMIT 5`,
    ),
  ])
  const [students] = studentCountRows
  const [teachers] = teacherCountRows
  const [classes] = classCountRows
  const [subjects] = subjectCountRows
  const [enrolment] = enrolmentRows
  const [upcomingExams] = examRows
  const [recentStudents] = studentRows
  const [recentNotices] = noticeRows

  res.json({
    kpis: { students: students[0]?.total ?? 0, teachers: teachers[0]?.total ?? 0, classes: classes[0]?.total ?? 0, subjects: subjects[0]?.total ?? 0 },
    enrolment,
    upcomingExams,
    recentStudents,
    recentNotices,
  })
})

router.get('/students', async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1)
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10))
  const search = String(req.query.search ?? '').trim()
  const classId = String(req.query.class_id ?? '').trim()
  const status = String(req.query.status ?? '').trim().toLowerCase()
  const conditions: string[] = []
  const params: Array<string | number> = []

  if (search) {
    conditions.push('(s.registration_no LIKE ? OR u.full_name LIKE ? OR u.email LIKE ? OR s.guardian_name LIKE ?)')
    const term = `%${search}%`
    params.push(term, term, term, term)
  }
  if (classId) {
    conditions.push('s.class_id = ?')
    params.push(Number(classId))
  }
  if (status === 'active' || status === 'inactive') {
    conditions.push('u.is_active = ?')
    params.push(status === 'active' ? 1 : 0)
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const [countRows] = await pool.execute<CountRow[]>(`SELECT COUNT(*) AS total FROM students s JOIN users u ON u.user_id = s.user_id JOIN classes c ON c.class_id = s.class_id ${where}`, params)
  const [students] = await pool.execute<StudentRecord[]>(
    `${studentSelect} ${where}
     ORDER BY s.enrollment_date DESC, s.student_id DESC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit],
  )

  res.json({ students, total: countRows[0]?.total ?? 0, page, limit })
})

router.post('/students', async (req, res) => {
  const parsed = studentSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide valid student and login details.' })
    return
  }
  const input = parsed.data
  const [classParts, section] = splitClassName(input.className)
  const connection = await pool.getConnection()

  try {
    await connection.beginTransaction()
    const [classRows] = await connection.execute<Array<RowDataPacket & { class_id: number }>>(
      'SELECT class_id FROM classes WHERE class_name = ? AND section = ? AND academic_year = ? LIMIT 1',
      [classParts, section, input.academicYear],
    )
    if (!classRows[0]) {
      await connection.rollback()
      res.status(400).json({ error: 'The selected class and section do not exist.' })
      return
    }

    const passwordHash = await bcrypt.hash(input.password, 12)
    const [userResult] = await connection.execute<ResultSetHeader>(
      'INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      [input.name, input.email, passwordHash, 'student'],
    )
    await connection.execute<ResultSetHeader>(
      `INSERT INTO students
       (user_id, class_id, roll_number, registration_no, date_of_birth, gender, address, guardian_name, guardian_phone, enrollment_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_DATE)`,
      [userResult.insertId, classRows[0].class_id, input.roll, input.registration_no, input.dob, input.gender.toLowerCase(), input.address, input.guardian, input.guardianPhone],
    )
    await connection.commit()
    res.status(201).json({
      student: {
        id: input.registration_no,
        name: input.name,
        email: input.email,
        academicYear: input.academicYear,
        className: input.className,
        roll: input.roll,
        guardian: input.guardian,
        guardianPhone: input.guardianPhone || null,
        status: 'Active',
        enrolledDate: new Date().toISOString().slice(0, 10),
        dob: input.dob,
        gender: input.gender,
        address: input.address,
        attendance: '—',
      },
    })
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
})

router.get('/students/:id', async (req, res) => {
  const [rows] = await pool.execute<StudentRecord[]>(
    `${studentSelect} WHERE s.registration_no = ? OR CAST(s.student_id AS CHAR) = ? LIMIT 1`,
    [req.params.id, req.params.id],
  )
  if (!rows[0]) {
    res.status(404).json({ error: 'Student not found.' })
    return
  }
  res.json({ student: rows[0] })
})

router.put('/students/:id', async (req, res) => {
  const parsed = studentUpdateSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide valid student details.' })
    return
  }
  const input = parsed.data
  const [className, section] = splitClassName(input.className)
  const connection = await pool.getConnection()
  try {
    await connection.beginTransaction()
    const [classes] = await connection.execute<Array<RowDataPacket & { class_id: number }>>(
      'SELECT class_id FROM classes WHERE class_name = ? AND section = ? AND academic_year = ? LIMIT 1',
      [className, section, input.academicYear],
    )
    if (!classes[0]) {
      await connection.rollback()
      res.status(400).json({ error: 'The selected class and section do not exist.' })
      return
    }
    const [students] = await connection.execute<Array<RowDataPacket & { student_id: number; user_id: number }>>(
      'SELECT student_id, user_id FROM students WHERE registration_no = ? OR CAST(student_id AS CHAR) = ? LIMIT 1',
      [req.params.id, req.params.id],
    )
    if (!students[0]) {
      await connection.rollback()
      res.status(404).json({ error: 'Student not found.' })
      return
    }
    await connection.execute('UPDATE users SET full_name = ?, email = ? WHERE user_id = ?', [input.name, input.email, students[0].user_id])
    await connection.execute(
      `UPDATE students SET class_id = ?, roll_number = ?, date_of_birth = ?, gender = ?, address = ?, guardian_name = ?, guardian_phone = ?
       WHERE student_id = ?`,
      [classes[0].class_id, input.roll, input.dob, input.gender.toLowerCase(), input.address, input.guardian, input.guardianPhone, students[0].student_id],
    )
    await connection.commit()
    const [updated] = await connection.execute<StudentRecord[]>(
      `${studentSelect} WHERE s.student_id = ? LIMIT 1`,
      [students[0].student_id],
    )
    res.json({ student: updated[0] })
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
})

router.patch('/students/:id/status', async (req, res) => {
  const status = z.enum(['active', 'inactive']).safeParse(req.body?.status)
  if (!status.success) {
    res.status(400).json({ error: 'Status must be active or inactive.' })
    return
  }
  const [result] = await pool.execute<ResultSetHeader>(
    `UPDATE users u JOIN students s ON s.user_id = u.user_id
     SET u.is_active = ? WHERE s.registration_no = ? OR CAST(s.student_id AS CHAR) = ?`,
    [status.data === 'active' ? 1 : 0, req.params.id, req.params.id],
  )
  if (result.affectedRows === 0) {
    res.status(404).json({ error: 'Student not found.' })
    return
  }
  res.status(200).json({ status: status.data })
})

router.get('/teachers', async (_req, res) => {
  const [records] = await pool.query(
    `SELECT u.user_id, u.full_name, u.email, u.phone, t.employee_code, t.department, t.qualification, t.hire_date
     FROM teachers t JOIN users u ON u.user_id = t.user_id ORDER BY u.full_name`,
  )
  res.json({ records })
})

router.post('/teachers', async (req, res) => {
  const schema = z.object({
    full_name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(150),
    password: z.string().min(12).max(72),
    phone: z.string().trim().max(20).default(''),
    employee_code: z.string().trim().min(1).max(40),
    department: z.string().trim().max(100).default(''),
    qualification: z.string().trim().max(150).default(''),
    hire_date: z.string().date().optional().or(z.literal('')),
  }).safeParse(req.body)
  if (!schema.success) {
    res.status(400).json({ error: 'Provide valid teacher and login details.' })
    return
  }
  const input = schema.data
  const connection = await pool.getConnection()
  try {
    await connection.beginTransaction()
    const passwordHash = await bcrypt.hash(input.password, 12)
    const [userResult] = await connection.execute<ResultSetHeader>(
      'INSERT INTO users (full_name, email, password_hash, role, phone) VALUES (?, ?, ?, ?, ?)',
      [input.full_name, input.email, passwordHash, 'teacher', input.phone || null],
    )
    await connection.execute(
      'INSERT INTO teachers (user_id, employee_code, department, qualification, hire_date) VALUES (?, ?, ?, ?, ?)',
      [userResult.insertId, input.employee_code, input.department || null, input.qualification || null, input.hire_date || null],
    )
    await connection.commit()
    res.status(201).json({ message: 'Teacher saved.' })
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
  }
})

router.get('/academic-years', async (_req, res) => {
  const [records] = await pool.query('SELECT academic_year, start_date, end_date, created_at FROM academic_years ORDER BY start_date DESC')
  res.json({ records })
})

router.post('/academic-years', async (req, res) => {
  const schema = z.object({ academic_year: z.string().trim().min(1).max(20), start_date: z.string().date(), end_date: z.string().date() }).safeParse(req.body)
  if (!schema.success || schema.data.end_date < schema.data.start_date) {
    res.status(400).json({ error: 'Provide an academic year with a valid date range.' })
    return
  }
  await pool.execute('INSERT INTO academic_years (academic_year, start_date, end_date) VALUES (?, ?, ?)', [schema.data.academic_year, schema.data.start_date, schema.data.end_date])
  res.status(201).json({ message: 'Academic year saved.' })
})

router.get('/classes', async (_req, res) => {
  const [records] = await pool.query('SELECT class_id, class_name, section, academic_year, created_at FROM classes ORDER BY academic_year DESC, class_name, section')
  res.json({ records })
})

router.post('/classes', async (req, res) => {
  const schema = z.object({ class_name: z.string().trim().min(1).max(80), section: z.string().trim().min(1).max(20), academic_year: z.string().trim().min(1).max(20) }).safeParse(req.body)
  if (!schema.success) {
    res.status(400).json({ error: 'Provide a class, section, and academic year.' })
    return
  }
  await pool.execute('INSERT INTO classes (class_name, section, academic_year) VALUES (?, ?, ?)', [schema.data.class_name, schema.data.section, schema.data.academic_year])
  res.status(201).json({ message: 'Class saved.' })
})

router.get('/subjects', async (_req, res) => {
  const [records] = await pool.query('SELECT subject_id, subject_code, subject_name, description, full_marks, pass_marks FROM subjects ORDER BY subject_name')
  res.json({ records })
})

router.post('/subjects', async (req, res) => {
  const schema = z.object({
    subject_code: z.string().trim().min(1).max(20),
    subject_name: z.string().trim().min(1).max(120),
    description: z.string().trim().default(''),
    full_marks: z.coerce.number().int().positive(),
    pass_marks: z.coerce.number().int().nonnegative(),
  }).safeParse(req.body)
  if (!schema.success || schema.data.pass_marks > schema.data.full_marks) {
    res.status(400).json({ error: 'Provide valid subject details and marks.' })
    return
  }
  await pool.execute('INSERT INTO subjects (subject_code, subject_name, description, full_marks, pass_marks) VALUES (?, ?, ?, ?, ?)', [schema.data.subject_code, schema.data.subject_name, schema.data.description || null, schema.data.full_marks, schema.data.pass_marks])
  res.status(201).json({ message: 'Subject saved.' })
})

router.get('/examinations', async (_req, res) => {
  const [records] = await pool.query(
    `SELECT exam_id, exam_name, academic_year, start_date, end_date, is_published, created_at
     FROM exams ORDER BY start_date DESC`,
  )
  res.json({ records })
})

router.post('/examinations', async (req, res) => {
  const schema = z.object({
    exam_name: z.string().trim().min(1).max(120),
    academic_year: z.string().trim().min(1).max(20),
    start_date: z.string().date(),
    end_date: z.string().date(),
    is_published: z.enum(['Draft', 'Published']),
  }).safeParse(req.body)
  if (!schema.success || schema.data.end_date < schema.data.start_date) {
    res.status(400).json({ error: 'Provide valid examination details and dates.' })
    return
  }
  const createdBy = Number(req.user?.id)
  await pool.execute(
    'INSERT INTO exams (exam_name, academic_year, start_date, end_date, is_published, created_by) VALUES (?, ?, ?, ?, ?, ?)',
    [schema.data.exam_name, schema.data.academic_year, schema.data.start_date, schema.data.end_date, schema.data.is_published === 'Published', createdBy],
  )
  res.status(201).json({ message: 'Examination saved.' })
})

router.get('/notices', async (_req, res) => {
  const [records] = await pool.query(
    `SELECT notice_id, title, content, category, target_role, event_date, created_at
     FROM notices ORDER BY created_at DESC`,
  )
  res.json({ records })
})

router.post('/notices', async (req, res) => {
  const schema = z.object({
    title: z.string().trim().min(1).max(180),
    content: z.string().trim().min(1),
    category: z.enum(['announcement', 'event', 'exam', 'deadline']),
    target_role: z.enum(['all', 'admin', 'teacher', 'student']),
    event_date: z.string().date().optional().or(z.literal('')),
  }).safeParse(req.body)
  if (!schema.success) {
    res.status(400).json({ error: 'Provide valid notice or event details.' })
    return
  }
  const postedBy = Number(req.user?.id)
  await pool.execute(
    'INSERT INTO notices (title, content, category, target_role, event_date, posted_by) VALUES (?, ?, ?, ?, ?, ?)',
    [schema.data.title, schema.data.content, schema.data.category, schema.data.target_role, schema.data.event_date || null, postedBy],
  )
  res.status(201).json({ message: 'Notice saved.' })
})

router.get('/audit-logs', async (_req, res) => {
  const [records] = await pool.query(
    `SELECT log_id, user_id, action, target_table, target_id, details, created_at
     FROM activity_logs ORDER BY created_at DESC LIMIT 200`,
  )
  res.json({ records })
})

router.post('/audit-logs', async (req, res) => {
  const schema = z.object({
    action: z.string().trim().min(1).max(100),
    target_table: z.string().trim().min(1).max(60),
    target_id: z.string().trim().max(60).default(''),
    details: z.string().trim().max(500).default(''),
  }).safeParse(req.body)
  if (!schema.success) {
    res.status(400).json({ error: 'Provide a valid audit action and target.' })
    return
  }
  const userId = Number(req.user?.id)
  await pool.execute(
    'INSERT INTO activity_logs (user_id, action, target_table, target_id, details, ip_address) VALUES (?, ?, ?, ?, ?, ?)',
    [userId, schema.data.action, schema.data.target_table, schema.data.target_id || null, schema.data.details || null, req.ip ?? null],
  )
  res.status(201).json({ message: 'Audit log saved.' })
})

export default router

const studentSelect = `SELECT s.registration_no AS id, u.full_name AS name, u.email,
CONCAT(c.class_name, ' - ', c.section) AS className, c.academic_year AS academicYear, s.roll_number AS roll,
  s.guardian_name AS guardian, s.guardian_phone AS guardianPhone,
  IF(u.is_active = 1, 'Active', 'Inactive') AS status,
  DATE_FORMAT(s.enrollment_date, '%b %d, %Y') AS enrolledDate,
  DATE_FORMAT(s.date_of_birth, '%Y-%m-%d') AS dob,
  CONCAT(UPPER(LEFT(s.gender, 1)), SUBSTRING(s.gender, 2)) AS gender,
  s.address, '—' AS attendance
  FROM students s JOIN users u ON u.user_id = s.user_id
  JOIN classes c ON c.class_id = s.class_id`

function splitClassName(value: string): [string, string] {
  const separator = value.lastIndexOf(' - ')
  if (separator < 0) return [value, '']
  return [value.slice(0, separator), value.slice(separator + 3)]
}
