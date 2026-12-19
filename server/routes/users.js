const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { protect, authorize } = require('../middleware/auth');
const upload = require('../middleware/upload');

// @desc    Get current logged in user
// @route   GET /api/v1/users/me
// @access  Private
router.get('/me', protect, async (req, res, next) => {
    try {
        const user = await User.findById(req.user.id);
        res.status(200).json({ success: true, data: user });
    } catch (error) {
        next(error);
    }
});

// @desc    Upload user avatar
// @route   POST /api/v1/users/me/avatar
// @access  Private
router.post('/me/avatar', protect, upload.single('file'), async (req, res, next) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, error: 'Please upload an image file' });
        }

        const fileUrl = req.file.path;

        const user = await User.findByIdAndUpdate(req.user.id, { profilePicture: fileUrl }, {
            new: true,
            runValidators: true
        });

        res.status(200).json({ success: true, data: user });
    } catch (error) {
        next(error);
    }
});

// @desc    Upload any user avatar (Admin/Manager only)
// @route   POST /api/v1/users/:id/avatar
// @access  Private/Admin/Manager
router.post('/:id/avatar', protect, authorize('SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'), upload.single('file'), async (req, res, next) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, error: 'Please upload an image file' });
        }

        const fileUrl = req.file.path;

        const user = await User.findByIdAndUpdate(req.params.id, { profilePicture: fileUrl }, {
            new: true,
            runValidators: true
        });

        if (!user) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }

        res.status(200).json({ success: true, data: user });
    } catch (error) {
        next(error);
    }
});

// @desc    Remove any user avatar (Admin/Manager only)
// @route   DELETE /api/v1/users/:id/avatar
// @access  Private/Admin/Manager
router.delete('/:id/avatar', protect, authorize('SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'), async (req, res, next) => {
    try {
        const user = await User.findByIdAndUpdate(req.params.id, { 
            profilePicture: null 
        }, {
            new: true,
            runValidators: true
        });

        if (!user) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }

        res.status(200).json({ success: true, data: user });
    } catch (error) {
        next(error);
    }
});

// @desc    Update user profile
// @route   PUT /api/v1/users/me
// @access  Private
router.put('/me', protect, async (req, res, next) => {
    try {
        // We allow all onboarding-related fields to be updated by the user
        const fieldsToUpdate = {
            firstName: req.body.firstName,
            lastName: req.body.lastName,
            'contactDetails.phone': req.body.phone,
            'contactDetails.address': req.body.address,
            dateOfBirth: req.body.dateOfBirth === '' ? null : req.body.dateOfBirth,
            gender: req.body.gender,
            maritalStatus: req.body.maritalStatus,
            fathersName: req.body.fathersName,
            bloodGroup: req.body.bloodGroup,
            aadharNumber: req.body.aadharNumber,
            panNumber: req.body.panNumber,
            pfNumber: req.body.pfNumber,
            // ctc: req.body.ctc, // Usually CTC shouldn't be editable by the employee
            qualification: req.body.qualification,
            experienceYears: req.body.experienceYears,
            bankDetails: req.body.bankDetails,
            insuranceDetails: req.body.insuranceDetails
        };

        // Clean up undefined fields
        Object.keys(fieldsToUpdate).forEach(key => fieldsToUpdate[key] === undefined && delete fieldsToUpdate[key]);

        const user = await User.findByIdAndUpdate(req.user.id, fieldsToUpdate, {
            new: true,
            runValidators: true
        });

        res.status(200).json({ success: true, data: user });
    } catch (error) {
        next(error);
    }
});

// @desc    Get all users (employees)
// @route   GET /api/v1/users
// @access  Private/HR_ADMIN/SUPER_ADMIN/MANAGER/EMPLOYEE
router.get('/', protect, authorize('SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'), async (req, res, next) => {
    try {
        const filter = req.user.role === 'MANAGER' ? { managerId: req.user.id } : {};
        const users = await User.find(filter).select('employeeId firstName lastName email role designation status managerId onboardingStatus profilePicture workMode performanceFactor joiningDate');
        res.status(200).json({ success: true, count: users.length, data: users });
    } catch (error) {
        next(error);
    }
});

// @desc    Add new user (employee)
// @route   POST /api/v1/users
// @access  Private/HR_ADMIN/SUPER_ADMIN/MANAGER
router.post('/', protect, authorize('SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'), async (req, res, next) => {
    try {
        const { firstName, lastName, role } = req.body || {};
        const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        const password = req.body?.password;
        const requestedRole = role || 'EMPLOYEE';
        if (typeof firstName !== 'string' || !firstName.trim() || typeof lastName !== 'string' || !lastName.trim() ||
            !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) || typeof password !== 'string' ||
            password.length < 12 || password.length > 128) {
            return res.status(400).json({ success: false, error: 'Provide valid names, email and a password of 12–128 characters' });
        }
        const permittedRole = req.user.role === 'SUPER_ADMIN' ||
            (req.user.role === 'HR_ADMIN' && requestedRole !== 'SUPER_ADMIN') ||
            (req.user.role === 'MANAGER' && requestedRole === 'EMPLOYEE');
        if (!['SUPER_ADMIN', 'HR_ADMIN', 'MANAGER', 'EMPLOYEE', 'FINANCE'].includes(requestedRole) || !permittedRole) {
            return res.status(403).json({ success: false, error: 'You are not permitted to create this role' });
        }
        const userExists = await User.findOne({ email });
        if (userExists) {
            return res.status(400).json({ success: false, error: 'User with this email already exists' });
        }

        // Find the user with the highest employee ID to avoid collisions after deletions
        const lastUser = await User.findOne({ employeeId: /^HEMS-/ }).sort({ employeeId: -1 });
        let nextNumber = 1;
        if (lastUser && lastUser.employeeId) {
            const lastNumber = parseInt(lastUser.employeeId.split('-')[1]);
            if (!isNaN(lastNumber)) {
                nextNumber = lastNumber + 1;
            }
        }
        const employeeId = `HEMS-${nextNumber.toString().padStart(4, '0')}`;

        // Create user with basic info - other details will be filled during onboarding
        const user = await User.create({
            employeeId,
            firstName,
            lastName,
            email,
            password,
            role: requestedRole,
            managerId: req.user.role === 'MANAGER' ? req.user.id : (req.body.managerId || undefined),
            status: 'ACTIVE',
            onboardingStatus: 'NOT_JOINED',
            workMode: req.body.workMode || 'WFO',
            performanceFactor: req.body.performanceFactor !== undefined ? req.body.performanceFactor : 100,
            isPFApplicable: req.body.isPFApplicable !== undefined ? req.body.isPFApplicable : true,
            isBonusApplicable: req.body.isBonusApplicable !== undefined ? req.body.isBonusApplicable : true,
            taxPercent: req.body.taxPercent || 0
        });

        res.status(201).json({ success: true, data: user });
    } catch (error) {
        next(error);
    }
});

// @desc    Get single user (employee)
// @route   GET /api/v1/users/:id
// @access  Private/HR_ADMIN/SUPER_ADMIN/MANAGER
router.get('/:id', protect, authorize('SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'), async (req, res, next) => {
    try {
        const filter = { _id: req.params.id };
        if (req.user.role === 'MANAGER') filter.managerId = req.user.id;
        const user = await User.findOne(filter).select('employeeId firstName lastName email role designation status managerId onboardingStatus profilePicture workMode performanceFactor joiningDate');
        if (!user) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }
        res.status(200).json({ success: true, data: user });
    } catch (error) {
        next(error);
    }
});

// @desc    Update any user (employee)
// @route   PUT /api/v1/users/:id
// @access  Private/HR_ADMIN/SUPER_ADMIN/MANAGER
router.put('/:id', protect, authorize('SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'), async (req, res, next) => {
    try {
        const targetFilter = { _id: req.params.id };
        if (req.user.role === 'MANAGER') targetFilter.managerId = req.user.id;
        const target = await User.findOne(targetFilter).select('role');
        if (!target) return res.status(404).json({ success: false, error: 'User not found' });
        if (target.role === 'SUPER_ADMIN' && req.user.role !== 'SUPER_ADMIN') {
            return res.status(403).json({ success: false, error: 'Only a Super Admin may modify a Super Admin account' });
        }
        const fieldsToUpdate = {
            firstName: req.body.firstName,
            lastName: req.body.lastName,
            email: req.body.email,
            role: req.body.role,
            designation: req.body.designation,
            status: req.body.status,
            'contactDetails.phone': req.body.phone,
            'contactDetails.address': req.body.address,
            dateOfBirth: req.body.dateOfBirth === '' ? null : req.body.dateOfBirth,
            gender: req.body.gender,
            maritalStatus: req.body.maritalStatus,
            ctc: req.body.ctc,
            resignationDate: req.body.resignationDate === '' ? null : req.body.resignationDate,
            resignationReason: req.body.resignationReason,
            workMode: req.body.workMode,
            performanceFactor: req.body.performanceFactor,
            isPFApplicable: req.body.isPFApplicable,
            isBonusApplicable: req.body.isBonusApplicable,
            taxPercent: req.body.taxPercent,
            managerId: req.body.managerId === '' ? null : req.body.managerId
        };

        console.log(`[UpdateUser] Updating user ${req.params.id} with:`, fieldsToUpdate);

        // Clean up undefined fields
        Object.keys(fieldsToUpdate).forEach(key => fieldsToUpdate[key] === undefined && delete fieldsToUpdate[key]);
        if (req.user.role === 'MANAGER') {
            const allowed = new Set(['firstName', 'lastName', 'designation', 'workMode', 'performanceFactor']);
            if (Object.keys(fieldsToUpdate).some((key) => !allowed.has(key))) {
                return res.status(403).json({ success: false, error: 'Managers cannot change roles, access, payroll or employment-status fields' });
            }
        } else if (req.user.role === 'HR_ADMIN' && fieldsToUpdate.role === 'SUPER_ADMIN') {
            return res.status(403).json({ success: false, error: 'Only a Super Admin may grant the Super Admin role' });
        }
        const user = await User.findOneAndUpdate(targetFilter, fieldsToUpdate, {
            new: true,
            runValidators: true
        });

        console.log(`[UpdateUser] User ${req.params.id} updated result:`, user ? { 
            performanceFactor: user.performanceFactor, 
            workMode: user.workMode 
        } : 'User not found');

        if (!user) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }

        res.status(200).json({ success: true, data: user });
    } catch (error) {
        next(error);
    }
});

// @desc    Delete user
// @route   DELETE /api/v1/users/:id
// @access  Private/SUPER_ADMIN/HR_ADMIN
router.delete('/:id', protect, authorize('SUPER_ADMIN', 'HR_ADMIN'), async (req, res, next) => {
    try {
        const user = await User.findById(req.params.id);
        if (!user || (req.user.role === 'HR_ADMIN' && user.role === 'SUPER_ADMIN')) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }
        await user.deleteOne();
        res.status(200).json({ success: true, data: {} });
    } catch (error) {
        next(error);
    }
});

// @desc    Admin reset user password
// @route   PUT /api/v1/users/:id/reset-password
// @access  Private/SUPER_ADMIN/HR_ADMIN
router.put('/:id/reset-password', protect, authorize('SUPER_ADMIN', 'HR_ADMIN'), async (req, res, next) => {
    try {
        const user = await User.findById(req.params.id);
        if (!user) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }
        
        if (req.user.role === 'HR_ADMIN' && user.role === 'SUPER_ADMIN') {
            return res.status(403).json({ success: false, error: 'Only a Super Admin may reset a Super Admin password' });
        }
        if (typeof req.body?.password !== 'string' || req.body.password.length < 12 || req.body.password.length > 128) {
            return res.status(400).json({ success: false, error: 'Password must be 12–128 characters' });
        }
        user.password = req.body.password;
        await user.save();

        res.status(200).json({ success: true, message: 'Password reset successful' });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
