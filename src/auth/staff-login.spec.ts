import { ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { UserRole } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';

describe('staff login', () => {
  const credentials = { identifier: 'staff@example.test', password: 'test-password' };
  const password_hash = bcrypt.hashSync(credentials.password, 4);

  it.each(Object.values(UserRole))('checks %s before creating a session', async (role) => {
    const users = {
      findByEmail: jest.fn().mockResolvedValue({
        id: 'test-user', full_name: 'Test User', email: credentials.identifier, password_hash, role,
      }),
      createSession: jest.fn().mockResolvedValue({ id: 'test-session' }),
    };
    const auth = new AuthService(users as unknown as UsersService, new JwtService({ secret: 'test' }));
    if (role === UserRole.Member) {
      await expect(auth.login(credentials, true)).rejects.toBeInstanceOf(ForbiddenException);
      expect(users.createSession).not.toHaveBeenCalled();
      await expect(auth.login(credentials)).resolves.toMatchObject({ user: { role } });
    } else {
      await expect(auth.login(credentials, true)).resolves.toMatchObject({ user: { role } });
      expect(users.createSession).toHaveBeenCalledTimes(1);
    }
  });
});
