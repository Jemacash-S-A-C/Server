import { AppDataSource } from '../src/data-source';
import { User, UserRole } from '../src/users/entities/user.entity';

async function main() {
  const [email, role, ...extra] = process.argv.slice(2);
  if (!email?.trim() || !Object.values(UserRole).includes(role as UserRole) || extra.length) {
    throw new Error('Uso: npm run user:role -- correo member|moderator|admin');
  }

  await AppDataSource.initialize();
  try {
    const result = await AppDataSource.getRepository(User).update(
      { email: email.trim().toLowerCase() },
      { role: role as UserRole },
    );
    if (!result.affected) throw new Error('No existe una cuenta con ese correo.');
    console.log(`Rol asignado: ${role}.`);
  } finally {
    await AppDataSource.destroy();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
